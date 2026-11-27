'use strict';
/*
  Автотесты очереди NothTune. Запуск: node tests/queue.test.js [путь к index.html]
  Берётся реальный код между маркерами QUEUE-CORE:BEGIN / QUEUE-CORE:END из index.html.
*/
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const htmlPath = process.argv[2] || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const m = html.match(/\/\* QUEUE-CORE:BEGIN \*\/([\s\S]*?)\/\* QUEUE-CORE:END \*\//);
if (!m) { console.error('Не найден блок QUEUE-CORE в ' + htmlPath); process.exit(2); }
const createPlayQueue = new Function(m[1] + '; return createPlayQueue;')();

// детерминированный генератор (seed)
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ids = (n, p = 't') => Array.from({ length: n }, (_, i) => p + i);
const results = [];
function test(name, fn) {
  try { fn(); results.push([true, name]); }
  catch (e) { results.push([false, name, e && e.message]); }
}
function ok(Q, label) { const e = Q.check(); assert.deepStrictEqual(e, [], (label || '') + ' инварианты: ' + e.join('; ')); }
// имитация плеера: выбрали трек -> он реально начал играть
function play(Q, r) { if (r && r.id != null) Q.markStarted(r.id); return r; }
function mk(seed, extra) { const Q = createPlayQueue(Object.assign({ rng: mulberry32(seed) }, extra || {})); Q.setShuffle(true); return Q; }

test('1-2. Цикл из 350 треков: каждый ровно один раз, без повторов, инварианты на каждом шаге', () => {
  const pool = ids(350), Q = mk(1);
  const seen = [play(Q, Q.start(pool, 't10', 'ctx')).id];
  ok(Q, 'start');
  for (let i = 1; i < 350; i++) { const r = play(Q, Q.next({ manual: true })); assert.ok(r.id, 'шаг ' + i); seen.push(r.id); ok(Q, 'шаг ' + i); }
  assert.strictEqual(seen.length, 350);
  assert.strictEqual(new Set(seen).size, 350, 'есть повторы внутри цикла');
  assert.deepStrictEqual([...seen].sort(), [...pool].sort(), 'не все треки прошли');
  assert.strictEqual(seen[0], 't10', 'выбранный трек должен играть первым');
});

test('3. Порядок меняется между циклами и не отсортирован', () => {
  const pool = ids(350), Q = mk(7); Q.setRepeat('all');
  const c1 = [play(Q, Q.start(pool, 't0', 'ctx')).id]; for (let i = 1; i < 350; i++) c1.push(play(Q, Q.next({})).id);
  const c2 = []; for (let i = 0; i < 350; i++) c2.push(play(Q, Q.next({})).id);
  assert.notDeepStrictEqual(c1, c2, 'циклы одинаковы');
  assert.notDeepStrictEqual(c1, [...pool], 'цикл = исходный порядок');
  assert.notDeepStrictEqual(c2, [...pool].sort(), 'цикл отсортирован');
  const fixed = c2.filter((x, i) => x === c1[i]).length;
  assert.ok(fixed < 20, 'слишком много совпадающих позиций: ' + fixed);
  assert.strictEqual(new Set(c2).size, 350, 'во втором цикле есть повторы');
  assert.strictEqual(Q.state.cycle, 2);
});

test('4. Обычный Next не вызывает перемешивание и не создаёт повторов; ручной пропуск считается пройденным', () => {
  let calls = 0; const base = mulberry32(3);
  const Q = createPlayQueue({ rng: () => { calls++; return base(); } }); Q.setShuffle(true);
  play(Q, Q.start(ids(350), 't5', 'ctx'));
  const afterBuild = calls; const seen = new Set(['t5']);
  for (let i = 0; i < 120; i++) { const r = Q.next({ manual: i % 2 === 0 }); play(Q, i % 3 ? r : null); assert.ok(!seen.has(r.id), 'повтор ' + r.id); seen.add(r.id); }
  assert.strictEqual(calls, afterBuild, 'Next не должен обращаться к генератору случайных чисел');
  ok(Q);
  for (const id of seen) assert.ok(Q.state.passed.has(id), 'пропущенный трек не помечен пройденным: ' + id);
});

test('5. Previous / Play-Pause / переключение режимов не ломают очередь', () => {
  const Q = mk(11); const pool = ids(60);
  const played = [play(Q, Q.start(pool, 't3', 'c')).id];
  for (let i = 0; i < 5; i++) played.push(play(Q, Q.next({manual: true})).id);
  const orderBefore = Q.state.order.slice(), posBefore = Q.state.pos;
  const back = [];
  for (let i = 0; i < 3; i++) back.push(play(Q, Q.prev()).id);
  assert.deepStrictEqual(back, [played[4], played[3], played[2]], 'Previous вернул не те треки');
  assert.deepStrictEqual(Q.state.order, orderBefore, 'Previous изменил порядок цикла');
  assert.strictEqual(Q.state.pos, posBefore, 'Previous сдвинул курсор цикла');
  ok(Q, 'после prev');
  const fwd = [play(Q, Q.next({manual: true})).id, play(Q, Q.next({manual: true})).id, play(Q, Q.next({manual: true})).id];
  assert.deepStrictEqual(fwd, [played[3], played[4], played[5]], 'вперёд после Previous пошли другие треки');
  const snap = JSON.stringify(Q.serialize());
  for (let i = 0; i < 5; i++) Q.markStarted(Q.current());
  assert.strictEqual(JSON.stringify(Q.serialize()), snap, 'повторный старт изменил состояние');
  const cur = Q.current();
  Q.setShuffle(false); ok(Q, 'shuffle off'); assert.strictEqual(Q.current(), cur); assert.strictEqual(Q.state.order[Q.state.pos], cur);
  assert.deepStrictEqual(Q.state.order, pool, 'при выключении Shuffle не вернулся порядок плейлиста');
  Q.setShuffle(true); ok(Q, 'shuffle on'); assert.strictEqual(Q.state.order[0], cur, 'текущий трек должен остаться первым');
  Q.setRepeat('one'); Q.setRepeat('all'); Q.setRepeat('off'); ok(Q, 'repeat'); assert.strictEqual(Q.current(), cur);
});

test('6. Перезапуск: состояние сохраняется и восстанавливается без повторной генерации', () => {
  const pool = ids(350), Q = mk(21); Q.setRepeat('all');
  play(Q, Q.start(pool, 't9', 'ctx')); for (let i = 0; i < 80; i++) play(Q, Q.next({}));
  Q.pinLast('t100'); Q.pinNext('t200');
  const data = JSON.parse(JSON.stringify(Q.serialize()));
  let rngCalls = 0; const R = createPlayQueue({ rng: () => { rngCalls++; return Math.random(); } });
  assert.ok(R.restore(data, { lib: new Set(pool) }));
  assert.strictEqual(rngCalls, 0, 'при восстановлении очередь не должна перегенерироваться');
  ok(R, 'restore');
  const a = Q.state, b = R.state;
  assert.deepStrictEqual(b.order, a.order); assert.strictEqual(b.pos, a.pos); assert.strictEqual(b.cur, a.cur);
  assert.deepStrictEqual(b.history, a.history.slice(-500)); assert.deepStrictEqual(b.recent, a.recent);
  assert.deepStrictEqual(b.pinned, a.pinned); assert.strictEqual(b.shuffle, a.shuffle); assert.strictEqual(b.repeat, a.repeat);
  assert.deepStrictEqual([...b.passed].sort(), [...a.passed].sort());
  for (let i = 0; i < 30; i++) assert.strictEqual(R.next({}).id, Q.next({}).id, 'ход очереди расходится после восстановления');
  const lib2 = pool.filter(x => x !== 't9' && x !== 't50').concat(['n1', 'n2', 'n3']);
  const R2 = createPlayQueue({ rng: mulberry32(5) }); assert.ok(R2.restore(data, { lib: new Set(lib2), pool: lib2 }));
  ok(R2, 'restore с изменённым составом');
  assert.ok(!R2.state.order.includes('t50') && ['n1', 'n2', 'n3'].every(x => R2.state.order.includes(x)));
  assert.strictEqual(new Set(R2.state.order).size, R2.state.order.length);
});

test('7. Добавление и удаление треков не создают дублей и потерь', () => {
  const Q = mk(31), pool = ids(100);
  play(Q, Q.start(pool, 't0', 'c')); for (let i = 0; i < 30; i++) play(Q, Q.next({}));
  const cur = Q.current();
  Q.setPool(pool.concat(['x1', 'x2', 'x3', 'x1'])); ok(Q, 'add');
  assert.strictEqual(Q.state.order.filter(x => x === 'x1').length, 1);
  assert.strictEqual(Q.current(), cur, 'добавление сбросило текущий трек');
  assert.ok(Q.state.pos >= 30, 'добавление сбросило цикл');
  Q.setPool(pool.concat(['x1', 'x2', 'x3']).filter(x => x !== 't70' && x !== 't71')); ok(Q, 'remove');
  const r = Q.purge(cur); assert.ok(r.wasCurrent); ok(Q, 'purge current'); assert.strictEqual(Q.current(), null);
  const nx = Q.next({ manual: true }); assert.ok(nx.id && nx.id !== cur, 'после удаления текущего нет следующего'); ok(Q, 'после purge+next');
  const rest = []; let g = 0; for (let r2 = play(Q, nx); r2 && r2.id && g < 400; r2 = play(Q, Q.next({})), g++) rest.push(r2.id);
  assert.strictEqual(new Set(rest).size, rest.length, 'повторы при доигрывании цикла');
  const all = new Set(Q.state.pool); assert.ok(!all.has('t70') && all.has('x2'));
  Q.pinLast('t5'); Q.pinLast('t5'); Q.pinNext('t5'); assert.strictEqual(Q.state.pinned.filter(x => x === 't5').length, 1);
});

test('8. Конец цикла: Repeat All запускает новый цикл; без Repeat — остановка, ручной Next начинает новый', () => {
  const pool = ids(20), Q = mk(41);
  play(Q, Q.start(pool, 't0', 'c')); let last; for (let i = 1; i < 20; i++) last = play(Q, Q.next({})).id;
  assert.strictEqual(Q.state.cycle, 1);
  const end = Q.next({}); assert.strictEqual(end.id, null); assert.ok(end.end, 'без Repeat на конце цикла должна быть остановка');
  const man = play(Q, Q.next({ manual: true })); assert.ok(man.id); assert.strictEqual(Q.state.cycle, 2); ok(Q, 'новый цикл вручную');
  assert.notStrictEqual(man.id, last, 'новый цикл начался с только что сыгранного трека');
  Q.setRepeat('all'); const seen = [man.id]; for (let i = 1; i < 20; i++) seen.push(play(Q, Q.next({})).id);
  assert.strictEqual(Q.state.cycle, 2); assert.strictEqual(new Set(seen).size, 20, 'повторы внутри второго цикла');
  const nx = play(Q, Q.next({})); assert.ok(nx.id); assert.strictEqual(Q.state.cycle, 3, 'Repeat All не начал новый цикл');
});

test('9. Пустой плейлист и плейлист из одного трека: без ошибок и бесконечных циклов', () => {
  const E = mk(1); assert.strictEqual(E.start([], null, 'e').id, null); assert.strictEqual(E.next({ manual: true }).id, null); assert.strictEqual(E.prev(), null); ok(E);
  E.setRepeat('all'); assert.strictEqual(E.next({}).id, null);
  const S = mk(2); const r = play(S, S.start(['a'], 'a', 's')); assert.strictEqual(r.id, 'a');
  assert.strictEqual(S.next({}).id, null, 'без Repeat один трек должен остановиться');
  const m2 = S.next({ manual: true }); assert.strictEqual(m2.id, 'a'); assert.ok(m2.replay);
  S.setRepeat('all'); assert.strictEqual(S.next({}).id, 'a'); ok(S);
  S.setRepeat('one'); const ro = S.next({}); assert.strictEqual(ro.id, 'a'); assert.ok(ro.replay);
  for (let i = 0; i < 1000; i++) S.next({}); ok(S);
});

test('10. Ошибка загрузки не приводит к бесконечным попыткам', () => {
  const Q = mk(51); play(Q, Q.start(ids(50), 't0', 'c'));
  const tried = new Set([Q.current()]); let attempts = 0, r = { id: Q.current() };
  while (r && r.id && attempts < 1000) { attempts++; r = Q.fail(Q.current()); if (r && r.id) { assert.ok(!tried.has(r.id), 'повторная попытка того же трека ' + r.id); tried.add(r.id); } }
  assert.ok(attempts <= 10, 'слишком много попыток: ' + attempts); assert.strictEqual(r.id, null);
  const F = mk(52); play(F, F.start(['a', 'b', 'c'], 'a', 'c')); let n = 0, q = { id: 'a' };
  while (q && q.id && n < 100) { n++; q = F.fail(F.current()); } assert.ok(n <= 3 + 1, 'малый плейлист: ' + n); ok(F);
  const G = mk(53); G.setRepeat('one'); play(G, G.start(ids(10), 't0', 'c')); const nx = G.fail('t0'); assert.ok(nx.id && nx.id !== 't0', 'при Repeat One ошибка должна продвигать очередь');
});

test('11. Быстрые Next и повторные/устаревшие события окончания не вызывают двойного переключения', () => {
  const Q = mk(61); play(Q, Q.start(ids(50), 't0', 'c')); const first = Q.current();
  const e1 = Q.ended(first); assert.ok(e1 && e1.id); const e2 = Q.ended(first); assert.strictEqual(e2, undefined, 'повторное ended переключило трек');
  const cur = Q.current(); Q.next({ manual: true }); Q.next({ manual: true }); Q.next({ manual: true });
  assert.strictEqual(Q.ended(cur), undefined, 'устаревшее ended переключило трек');
  const before = Q.state.pos, c2 = Q.current(); Q.ended(c2); Q.ended(c2); assert.strictEqual(Q.state.pos, before + 1, 'ended обработано дважды'); ok(Q);
  const h = Q.state.history.length; Q.next({ manual: true }); Q.next({ manual: true }); assert.strictEqual(Q.state.history.length, h, 'не начатые треки попали в историю');
});

test('12. Повторный Play / выбор текущего трека не добавляет его в очередь', () => {
  const Q = mk(71), pool = ids(40); play(Q, Q.start(pool, 't4', 'c')); for (let i = 0; i < 5; i++) play(Q, Q.next({}));
  const cur = Q.current(), snap = JSON.stringify(Q.serialize());
  const r = Q.start(pool, cur, 'c'); assert.strictEqual(r.id, cur); assert.ok(r.replay);
  const j = Q.jump(cur); assert.ok(j.replay); assert.strictEqual(Q.pinNext(cur), false); assert.strictEqual(Q.pinLast(cur), false);
  assert.strictEqual(JSON.stringify(Q.serialize()), snap, 'состояние изменилось'); ok(Q);
  assert.strictEqual(Q.state.order.filter(x => x === cur).length, 1);
});

test('13. Защита от недавних повторов: первые позиции нового цикла не содержат последние 100 треков', () => {
  const pool = ids(350), Q = mk(81); Q.setRepeat('all');
  play(Q, Q.start(pool, 't0', 'c')); for (let i = 1; i < 350; i++) play(Q, Q.next({}));
  for (let cycle = 0; cycle < 4; cycle++) {
    const last100 = new Set(Q.state.recent.slice(-100));
    const first = play(Q, Q.next({})); const nextOnes = [first.id]; for (let i = 1; i < 100; i++) nextOnes.push(play(Q, Q.next({})).id);
    const clash = nextOnes.filter(x => last100.has(x)); assert.strictEqual(clash.length, 0, 'цикл ' + cycle + ': недавние треки в первых 100 позициях: ' + clash.length);
    for (let i = 100; i < 350; i++) play(Q, Q.next({}));
  }
  const small = mk(82, { recentLimit: 100 }); play(small, small.start(ids(30), 't0', 'c')); for (let i = 1; i < 30; i++) play(small, small.next({}));
  const r = small.next({ manual: true }); assert.ok(r.id); ok(small, 'лимит больше пула');
  const s2 = new Set([r.id]); for (let i = 1; i < 30; i++) s2.add(play(small, small.next({})).id); assert.strictEqual(s2.size, 30);
  const z = mk(83, { recentLimit: 0 }); play(z, z.start(ids(30), 't0', 'c')); for (let i = 1; i < 30; i++) play(z, z.next({})); ok(z);
});

test('14. История фиксирует только реально начатые воспроизведения; несколько циклов подряд сохраняют инварианты', () => {
  const Q = mk(91); play(Q, Q.start(ids(25), 't0', 'c')); const h0 = Q.state.history.length;
  Q.next({ manual: true }); Q.next({ manual: true }); assert.strictEqual(Q.state.history.length, h0);
  play(Q, { id: Q.current() }); assert.strictEqual(Q.state.history.length, h0 + 1);
  Q.setRepeat('all'); for (let i = 0; i < 400; i++) { const r = play(Q, Q.next({ manual: i % 7 === 0 })); assert.ok(r.id); if (i % 5 === 0) Q.prev(); if (i % 11 === 0) ok(Q, 'шаг ' + i); }
  ok(Q); assert.ok(Q.state.recent.length <= 400 && new Set(Q.state.recent).size === Q.state.recent.length);
});

test('15. Обычное и умное перемешивание: у обычного нет памяти о недавних, у умного есть; переключение на лету безопасно', () => {
  function clashes(smart) {
    const Q = createPlayQueue({ rng: mulberry32(81), smart }); Q.setShuffle(true); Q.setRepeat('all');
    play(Q, Q.start(ids(350), 't0', 'c')); for (let i = 1; i < 350; i++) play(Q, Q.next({}));
    const last100 = new Set(Q.state.recent.slice(-100)); let n = 0;
    for (let i = 0; i < 100; i++) if (last100.has(play(Q, Q.next({})).id)) n++;
    return n;
  }
  assert.strictEqual(clashes(true), 0, 'умное: недавние попали в начало круга');
  assert.ok(clashes(false) > 0, 'обычное не должно иметь памяти (ожидались совпадения)');
  const Q = mk(5); play(Q, Q.start(ids(80), 't1', 'c')); for (let i = 0; i < 10; i++) play(Q, Q.next({}));
  const cur = Q.current(), passed = [...Q.state.passed].sort().join();
  Q.setSmart(false); ok(Q, 'smart off'); Q.setSmart(true); ok(Q, 'smart on');
  assert.strictEqual(Q.current(), cur); assert.strictEqual([...Q.state.passed].sort().join(), passed, 'переключение типа сбросило пройденные');
});

let failed = 0;
for (const r of results) { if (r[0]) console.log('  ✓ ' + r[1]); else { failed++; console.log('  ✗ ' + r[1] + '\n      ' + r[2]); } }
console.log('\n' + (results.length - failed) + ' из ' + results.length + ' тестов пройдено');
process.exit(failed ? 1 : 0);
