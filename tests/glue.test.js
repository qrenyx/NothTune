'use strict';
/*
  Интеграционный тест «клея» плеера: берётся реальный код playList/next/prev/handleQ и обработчики событий audio
  (ended / playing / error) из index.html и запускается с подставным <audio>. Запуск: node tests/glue.test.js [index.html]
*/
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'index.html'), 'utf8');
const core = html.match(/\/\* QUEUE-CORE:BEGIN \*\/[\s\S]*?\/\* QUEUE-CORE:END \*\//)[0];
const glue = html.match(/const qModes=[\s\S]*?(?=function glowFrom\()/)[0];
const events = (html.match(/^audio\.addEventListener\('(ended|playing|play|error)'.*$/gm) || []).join('\n');
assert.ok(glue && events.includes("'ended'") && events.includes("'playing'") && events.includes("'error'"), 'не найден код плеера');
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function build(n, seed) {
  const code = `${core}
  const Q=createPlayQueue({rng:RNG});
  const listeners={};
  const audio={paused:true,ended:false,_t:0,_s:'',plays:0,get currentTime(){return this._t},set currentTime(v){this._t=v;this.ended=false},get src(){return this._s},set src(v){this._s=v;this.ended=false},play(){this.paused=false;this.plays++;return Promise.resolve()},pause(){this.paused=true},removeAttribute(){this._s=''},getAttribute(){return this._s||null},addEventListener(n,f){listeners[n]=f}};
  const byId=new Map();for(let i=0;i<N;i++)byId.set('t'+i,{id:'t'+i,title:'T'+i,url:'blob:t'+i});
  let cur=null,shuffle=false,repeat=0,srcMode='local',lastCt=null,sessSec=0,sessCounted=false,playCtx='',toasts=[];
  const ctx={state:'running'},S={npAuto:false,npOpen:false};
  const leaveSpotify=()=>{},wire=()=>{},updateNow=()=>{},markPlaying=()=>{},toast=m=>toasts.push(m),viewKey=()=>'view',toggleNp=()=>{},matchMedia=()=>({matches:true}),spApi=()=>Promise.resolve(),spHandle=()=>{},spPoll=()=>{},spPlayList=()=>{};
  ${glue}
  ${events}
  return {Q,audio,listeners,byId,playList,next,prev,toasts,end(){audio.ended=true;listeners.ended()},
    get cur(){return cur},set shuffle(v){shuffle=v},set repeat(v){repeat=v}};`;
  return new Function('RNG', 'N', code)(mulberry32(seed), n);
}
const results = []; const test = (name, fn) => { try { fn(); results.push([true, name]); } catch (e) { results.push([false, name, e.message]); } };
const list = n => Array.from({ length: n }, (_, i) => ({ id: 't' + i }));

test('G1. Автопереход: ended + playing продвигают очередь ровно на один трек, дубли ended игнорируются', () => {
  const P = build(60, 1); P.shuffle = true; P.playList(list(60), 5);
  const seen = [P.cur.id]; P.listeners.playing();
  for (let i = 0; i < 59; i++) { P.end(); P.listeners.ended(); P.listeners.ended(); seen.push(P.cur.id); P.listeners.playing(); P.listeners.playing(); }
  assert.strictEqual(new Set(seen).size, 60, 'повторы или двойные переходы: ' + new Set(seen).size);
  assert.strictEqual(P.Q.check().length, 0);
  assert.strictEqual(seen[0], 't5');
});

test('G2. Конец цикла без Repeat: остановка и пауза; Next вручную начинает новый цикл', () => {
  const P = build(8, 2); P.shuffle = true; P.playList(list(8), 0); P.listeners.playing();
  for (let i = 0; i < 7; i++) { P.end(); P.listeners.playing(); }
  P.audio.paused = false; P.end();
  assert.strictEqual(P.audio.paused, true, 'после конца цикла плеер должен остановиться');
  const before = P.Q.state.cycle; P.next(true); assert.strictEqual(P.Q.state.cycle, before + 1);
});

test('G3. Previous/Next: возвращает реально начатый трек и снова вперёд по тем же трекам', () => {
  const P = build(30, 3); P.shuffle = true; P.playList(list(30), 2); P.listeners.playing();
  const played = [P.cur.id]; for (let i = 0; i < 4; i++) { P.next(true); P.listeners.playing(); played.push(P.cur.id); }
  const back = []; for (let i = 0; i < 3; i++) { P.prev(); P.listeners.playing(); back.push(P.cur.id); }
  assert.deepStrictEqual(back, [played[3], played[2], played[1]]);
  const fwd = []; for (let i = 0; i < 3; i++) { P.next(true); P.listeners.playing(); fwd.push(P.cur.id); }
  assert.deepStrictEqual(fwd, [played[2], played[3], played[4]]);
  assert.strictEqual(P.Q.check().length, 0);
});

test('G4. Ошибка загрузки: поочерёдный переход вперёд и остановка, без бесконечных попыток', () => {
  const P = build(40, 4); P.shuffle = true; P.playList(list(40), 0);
  const tried = new Set([P.cur.id]); let n = 0;
  while (!P.audio.paused && n < 100) { n++; const before = P.cur.id; P.listeners.error(); if (P.audio.paused) break; assert.notStrictEqual(P.cur.id, before); assert.ok(!tried.has(P.cur.id), 'повтор после ошибки'); tried.add(P.cur.id); }
  assert.ok(n <= 11, 'слишком много попыток: ' + n); assert.strictEqual(P.audio.paused, true);
  assert.ok(P.toasts.length >= 1);
});

test('G5. Повторный запуск текущего трека и Repeat One не дублируют историю и очередь', () => {
  const P = build(20, 5); P.shuffle = true; P.playList(list(20), 3); P.listeners.playing();
  const snap = JSON.stringify(P.Q.state.order) + P.Q.state.history.length;
  P.playList(list(20), 3); P.listeners.playing();
  assert.strictEqual(JSON.stringify(P.Q.state.order) + P.Q.state.history.length, snap, 'повторный выбор текущего изменил очередь/историю');
  P.repeat = 2; const id = P.cur.id; for (let i = 0; i < 5; i++) { P.end(); P.listeners.playing(); assert.strictEqual(P.cur.id, id); }
  assert.strictEqual(P.Q.state.history.length, 1, 'Repeat One засорил историю');
});

let failed = 0; for (const r of results) { if (r[0]) console.log('  ✓ ' + r[1]); else { failed++; console.log('  ✗ ' + r[1] + '\n      ' + r[2]); } }
console.log('\n' + (results.length - failed) + ' из ' + results.length + ' интеграционных тестов пройдено'); process.exit(failed ? 1 : 0);
