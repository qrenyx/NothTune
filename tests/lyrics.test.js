'use strict';
/* Автотесты разбора текстов песен. Запуск: node tests/lyrics.test.js [index.html]. Берётся реальный код между LYRICS-CORE:BEGIN / END из index.html. */
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\* LYRICS-CORE:BEGIN \*\/([\s\S]*?)\/\* LYRICS-CORE:END \*\//);
if (!m) { console.error('Не найден блок LYRICS-CORE'); process.exit(2); }
const { parseLyrics, lyricIndexAt } = new Function(m[1] + '; return {parseLyrics,lyricIndexAt};')();
const results = []; const test = (n, f) => { try { f(); results.push([true, n]); } catch (e) { results.push([false, n, e.message]); } };

test('L1. LRC с таймкодами: строки, порядок, метаданные игнорируются', () => {
  const r = parseLyrics('[ar:Artist]\n[ti:Song]\n[00:12.50]Первая\n[00:20.00]Вторая\n[01:05.25]Третья');
  assert.strictEqual(r.synced, true); assert.strictEqual(r.lines.length, 3);
  assert.deepStrictEqual(r.lines.map(x => x.text), ['Первая', 'Вторая', 'Третья']);
  assert.ok(Math.abs(r.lines[0].t - 12.5) < 1e-9 && Math.abs(r.lines[2].t - 65.25) < 1e-9);
});
test('L2. Несколько меток в одной строке, сортировка по времени, CRLF и BOM', () => {
  const r = parseLyrics('\uFEFF[00:30.00][00:10.00]Припев\r\n[00:20.00]Куплет\r\n');
  assert.deepStrictEqual(r.lines.map(x => [x.t, x.text]), [[10, 'Припев'], [20, 'Куплет'], [30, 'Припев']]);
});
test('L3. [offset:] сдвигает строки (положительное значение — раньше), время не уходит в минус', () => {
  const r = parseLyrics('[offset:+500]\n[00:01.00]A\n[00:03.00]B');
  assert.ok(Math.abs(r.lines[0].t - 0.5) < 1e-9 && Math.abs(r.lines[1].t - 2.5) < 1e-9);
  const z = parseLyrics('[offset:5000]\n[00:01.00]A\n[00:03.00]B'); assert.strictEqual(z.lines[0].t, 0);
});
test('L4. «Улучшенный» LRC: пословные метки убираются, форматы [мм:сс] и [мм:сс:xx] поддерживаются', () => {
  const r = parseLyrics('[00:05]<00:05.00>Hello <00:05.50>world\n[00:08:50]Next');
  assert.strictEqual(r.lines[0].text, 'Hello world'); assert.ok(Math.abs(r.lines[1].t - 8.5) < 1e-9);
});
test('L5. Обычный текст без таймкодов: строки сохраняются, пустые сжимаются, края обрезаются', () => {
  const r = parseLyrics('\n\nСтрока один\nСтрока два\n\n\n\nСтрока три\n\n');
  assert.strictEqual(r.synced, false);
  assert.deepStrictEqual(r.lines.map(x => x.text), ['Строка один', 'Строка два', '', 'Строка три']);
  assert.ok(r.lines.every(x => x.t === null));
});
test('L6. Одна случайная метка времени — не синхронизированный текст', () => {
  const r = parseLyrics('Привет [00:10.00] мир\nвторая строка'); assert.strictEqual(r.synced, false);
  assert.strictEqual(r.lines[0].text, 'Привет  мир'.replace('  ', '  ')); 
});
test('L7. Пустой и некорректный ввод не вызывает ошибок', () => {
  for (const v of ['', null, undefined, '   \n  ', '[00:xx]abc', '[ar:x]']) { const r = parseLyrics(v); assert.strictEqual(r.synced, false); assert.ok(Array.isArray(r.lines)); }
});
test('L8. Активная строка: бинарный поиск на 400 строках совпадает с линейным', () => {
  const lines = Array.from({ length: 400 }, (_, i) => ({ t: i * 3.7, text: 'x' + i }));
  assert.strictEqual(lyricIndexAt(lines, -1), -1); assert.strictEqual(lyricIndexAt(lines, 0), 0);
  for (let p = 0; p < 1500; p += 1.3) { let a = -1; for (let i = 0; i < lines.length; i++) if (lines[i].t <= p + 0.12) a = i; assert.strictEqual(lyricIndexAt(lines, p), a, 'pos ' + p); }
  assert.strictEqual(lyricIndexAt([], 5), -1);
});
// Разбор тега USLT (тексты в ID3) — берётся реальный код uslt()/dec() из index.html
const decSrc = html.match(/function dec\(b,enc\)\{[\s\S]*?\n\}\n/), usltSrc = html.match(/function uslt\(d\)\{[\s\S]*?\n\}\n/);
test('L9. Тег USLT: UTF-8, UTF-16 (с BOM), Latin-1/cp1251, описание пропускается', () => {
  assert.ok(decSrc && usltSrc, 'не найден код uslt()');
  const uslt = new Function(decSrc[0] + usltSrc[0] + '; return uslt;')();
  const text = 'Привет, мир\n[00:01.00]строка';
  const u8 = Buffer.from(text, 'utf8');
  assert.strictEqual(uslt(Buffer.concat([Buffer.from([3]), Buffer.from('rus'), Buffer.from('desc'), Buffer.from([0]), u8])), text);
  const u16 = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, 'utf16le')]);
  const descU16 = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('d', 'utf16le'), Buffer.from([0, 0])]);
  assert.strictEqual(uslt(Buffer.concat([Buffer.from([1]), Buffer.from('rus'), descU16, u16])), text);
  assert.strictEqual(uslt(Buffer.concat([Buffer.from([0]), Buffer.from('eng'), Buffer.from([0]), Buffer.from('Hello world')])), 'Hello world');
  assert.strictEqual(uslt(Buffer.concat([Buffer.from([3]), Buffer.from('eng'), Buffer.from([0])])), '');
});

let failed = 0; for (const r of results) { if (r[0]) console.log('  ✓ ' + r[1]); else { failed++; console.log('  ✗ ' + r[1] + '\n      ' + r[2]); } }
console.log('\n' + (results.length - failed) + ' из ' + results.length + ' тестов текстов пройдено'); process.exit(failed ? 1 : 0);
