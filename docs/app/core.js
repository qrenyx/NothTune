'use strict';
/*
  NothTune Mobile — чистое ядро без DOM.
  Здесь живут очередь воспроизведения и разбор текстов песен.
  Файл можно запускать в браузере (window.NothCore) и в Node (require).
*/

/* QUEUE-CORE:BEGIN */
/*
  Очередь воспроизведения (Cycle Shuffle). Чистая логика без DOM.
  Единый источник истины: всё состояние очереди хранится в одном объекте `st`.
  Режимы: приоритет Repeat One > Repeat All > Shuffle-цикл > остановка (Repeat выкл).
*/
function createPlayQueue(opt){
 opt=opt||{};
 const rng=typeof opt.rng==='function'?opt.rng:Math.random;
 const st={
  pool:[],poolSet:new Set(),   // полный набор доступных треков контекста (в порядке плейлиста)
  order:[],pos:-1,             // порядок текущего цикла и позиция курсора
  passed:new Set(),            // треки, пройденные в текущем цикле (== order[0..pos])
  skipped:new Set(),           // убранные из очереди на этот цикл
  failed:new Set(),            // не загрузились в этом цикле
  pinned:[],                   // пользовательская очередь («играть следующим» / «в конец»)
  history:[],hpos:-1,pending:false, // реально начатые воспроизведения и указатель
  recent:[],                   // последние уникальные проигранные (защита от повторов между циклами)
  cur:null,shuffle:false,repeat:'off',cycle:0,ctx:'',
  seq:0,startedSeq:-1,endedSeq:-1,failStreak:0,
  smart:opt.smart!==false,     // «умное» перемешивание: помнит недавние треки между кругами и запусками
  recentLimit:opt.recentLimit==null?100:Math.max(0,opt.recentLimit|0)
 };
 let listener=null;
 const changed=()=>{if(listener)listener()};
 const uniq=a=>{const s=new Set(),o=[];for(const x of a){if(x!==undefined&&x!==null&&!s.has(x)){s.add(x);o.push(x)}}return o};
 const has=x=>x!==undefined&&x!==null;
 function fy(a){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));const t=a[i];a[i]=a[j];a[j]=t}return a}
 // Fisher–Yates + «недавние» не ставим в ближайшие позиции (если есть альтернативы)
 function shuffleAvoid(items){
  const sh=fy(items);
  const R=new Set(st.smart&&st.recentLimit>0?st.recent.slice(-st.recentLimit):[]);
  const fresh=sh.filter(x=>!R.has(x)),stale=sh.filter(x=>R.has(x));
  const g=Math.min(stale.length,fresh.length);
  return fresh.slice(0,g).concat(fy(fresh.slice(g).concat(stale)));
 }
 const recompute=()=>{st.passed=new Set(st.order.slice(0,st.pos+1))};
 function newCycle(first){
  st.cycle++;st.skipped.clear();st.failed.clear();
  const ids=st.pool;
  if(st.shuffle){
   if(has(first)&&st.poolSet.has(first)){st.order=[first].concat(shuffleAvoid(ids.filter(x=>x!==first)));st.pos=0}
   else{st.order=shuffleAvoid(ids);st.pos=-1}
  }else{
   st.order=ids.slice();st.pos=has(first)?st.order.indexOf(first):-1;
  }
  recompute();
 }
 function setCur(id,histIdx){
  st.cur=id;st.seq++;
  if(histIdx!==undefined){st.hpos=histIdx;st.pending=false}
  else{st.hpos=st.history.length;st.pending=true}
 }
 // выбрать трек как новое воспроизведение внутри текущего цикла
 function takeFromOrder(id){
  if(!st.poolSet.has(id))return false;
  if(!st.shuffle){
   let idx=st.order.indexOf(id);
   if(idx<0){st.order=st.pool.slice();idx=st.order.indexOf(id)}
   st.pos=idx;st.skipped.delete(id);recompute();return true;
  }
  const idx=st.order.indexOf(id);
  if(idx>=0&&idx<=st.pos)return false;      // уже пройден в этом цикле — это повтор, порядок не трогаем
  if(idx>st.pos)st.order.splice(idx,1);
  st.skipped.delete(id);
  st.order.splice(st.pos+1,0,id);st.pos++;st.passed.add(id);return true;
 }
 function select(id){takeFromOrder(id);setCur(id)}
 function nextIdx(){
  for(let j=st.pos+1;j<st.order.length;j++){if(!st.failed.has(st.order[j]))return j}
  return -1;
 }
 function next(o){
  o=o||{};const manual=!!o.manual,before=st.cur;
  if(!st.pool.length&&!st.pinned.length&&before===null)return{id:null,end:true};
  if(st.repeat==='one'&&!manual&&!o.afterError&&before!==null){st.seq++;changed();return{id:before,replay:true}}
  if(!st.pending&&st.hpos>=0&&st.hpos<st.history.length-1){          // после «назад» идём вперёд по истории
   const i=st.hpos+1;setCur(st.history[i],i);changed();return{id:st.cur};
  }
  while(st.pinned.length){                                              // пользовательская очередь
   const id=st.pinned.shift();
   if(id===before)continue;
   select(id);changed();return{id};
  }
  let j=nextIdx();
  if(j<0){
   if((st.repeat==='all'||manual)&&st.pool.length){newCycle();j=nextIdx()}
   if(j<0)return{id:null,end:true};
  }
  for(let k=st.pos+1;k<=j;k++)st.passed.add(st.order[k]);
  st.pos=j;const id=st.order[j];
  setCur(id);changed();
  const r={id};if(id===before)r.replay=true;return r;
 }
 function prev(){
  if(st.cur===null)return null;
  const target=st.pending?st.history.length-1:st.hpos-1;
  if(target<0){st.seq++;changed();return{id:st.cur,restart:true}}
  setCur(st.history[target],target);changed();return{id:st.cur};
 }
 function markStarted(id){
  if(id!==st.cur||st.startedSeq===st.seq)return false;
  st.startedSeq=st.seq;st.failStreak=0;
  if(st.pending){st.history.push(id);if(st.history.length>1000)st.history.shift();st.hpos=st.history.length-1;st.pending=false}
  const i=st.recent.indexOf(id);if(i>=0)st.recent.splice(i,1);
  st.recent.push(id);if(st.recent.length>400)st.recent.shift();
  changed();return true;
 }
 function ended(id){
  if(id!==st.cur||st.endedSeq===st.seq)return undefined;   // устаревшее или повторное событие
  st.endedSeq=st.seq;return next({});
 }
 function fail(id){
  if(id!==st.cur)return undefined;
  st.failed.add(id);st.failStreak++;
  const cap=Math.min(10,Math.max(1,st.pool.length+st.pinned.length));
  if(st.failStreak>=cap)return{id:null,end:true,failedAll:true};
  return next({afterError:true});
 }
 // новый контекст воспроизведения или переход внутри текущего
 function start(ids,startId,ctx){
  ids=uniq(ids);if(!ids.length)return{id:null,end:true};
  if(!has(startId)||!ids.includes(startId))startId=ids[0];
  ctx=ctx||'';const before=st.cur;
  if(ctx&&ctx===st.ctx&&st.poolSet.size>0){
   setPool(ids);
   if(startId===st.cur){st.seq++;changed();return{id:startId,replay:true}}
   select(startId);changed();return{id:startId};
  }
  st.ctx=ctx;st.pool=ids;st.poolSet=new Set(ids);
  newCycle(startId);setCur(startId);changed();
  const r={id:startId};if(startId===before)r.replay=true;return r;
 }
 // согласование с изменившимся списком (добавление/удаление) без сброса цикла
 function setPool(ids){
  ids=uniq(ids);const set=new Set(ids);
  const before=st.order.slice(0,st.pos+1).filter(x=>set.has(x));
  const after=st.order.slice(st.pos+1).filter(x=>set.has(x));
  const present=new Set(before.concat(after));
  const skipped=new Set([...st.skipped].filter(x=>set.has(x)));
  const added=ids.filter(x=>!present.has(x)&&!skipped.has(x));
  if(st.shuffle){
   for(const id of added){after.splice(Math.floor(rng()*(after.length+1)),0,id)}
   st.order=before.concat(after);st.pos=before.length-1;
  }else{
   st.order=ids.filter(x=>!skipped.has(x));
   st.pos=has(st.cur)&&st.order.includes(st.cur)?st.order.indexOf(st.cur):Math.min(before.length-1,st.order.length-1);
  }
  st.skipped=skipped;st.failed=new Set([...st.failed].filter(x=>set.has(x)));
  st.pool=ids;st.poolSet=set;recompute();changed();
 }
 // трек удалён из библиотеки совсем
 function purge(id){
  const wasCurrent=st.cur===id;
  st.pinned=st.pinned.filter(x=>x!==id);st.recent=st.recent.filter(x=>x!==id);
  st.skipped.delete(id);st.failed.delete(id);
  if(st.poolSet.has(id))setPool(st.pool.filter(x=>x!==id));
  let removedBefore=0;
  for(let i=0;i<st.history.length;i++){if(st.history[i]===id&&i<st.hpos)removedBefore++}
  st.history=st.history.filter(x=>x!==id);
  if(wasCurrent){st.cur=null;st.pending=true;st.hpos=st.history.length;st.seq++}
  else if(!st.pending)st.hpos=Math.max(0,Math.min(st.history.length-1,st.hpos-removedBefore));
  else st.hpos=st.history.length;
  changed();return{wasCurrent};
 }
 function pinNext(id){if(!has(id)||id===st.cur)return false;st.pinned=st.pinned.filter(x=>x!==id);st.pinned.unshift(id);changed();return true}
 function pinLast(id){if(!has(id)||id===st.cur||st.pinned.includes(id))return false;st.pinned.push(id);changed();return true}
 function dequeue(id){
  const k=st.pinned.indexOf(id);
  if(k>=0){st.pinned.splice(k,1);changed();return true}
  const idx=st.order.indexOf(id);
  if(idx>st.pos){st.order.splice(idx,1);st.skipped.add(id);changed();return true}
  return false;
 }
 function reshuffleUpcoming(){
  st.order=st.order.slice(0,st.pos+1).concat(shuffleAvoid(st.order.slice(st.pos+1)));changed();
 }
 function jump(id){
  if(!has(id)||id===st.cur){if(id===st.cur){st.seq++;changed();return{id,replay:true}}return null}
  const k=st.pinned.indexOf(id);if(k>=0)st.pinned.splice(k,1);
  select(id);changed();return{id};
 }
 function setShuffle(on){
  on=!!on;if(on===st.shuffle)return;st.shuffle=on;
  if(!st.pool.length){changed();return}
  if(on){newCycle(st.poolSet.has(st.cur)?st.cur:undefined)}
  else{st.order=st.pool.slice();st.pos=st.poolSet.has(st.cur)?st.order.indexOf(st.cur):-1;st.skipped.clear();recompute()}
  changed();
 }
 function setRepeat(m){if(['off','all','one'].includes(m)&&m!==st.repeat){st.repeat=m;changed()}}
 function setRecentLimit(n){st.recentLimit=Math.max(0,n|0);}
 function setSmart(on){
  on=!!on;if(on===st.smart)return;st.smart=on;
  if(st.shuffle&&st.order.length>st.pos+1)reshuffleUpcoming();else changed();
 }
 function peek(){
  if(st.repeat==='one')return null;
  if(!st.pending&&st.hpos>=0&&st.hpos<st.history.length-1)return st.history[st.hpos+1];
  if(st.pinned.length)return st.pinned[0];
  const j=nextIdx();if(j>=0)return st.order[j];
  if(st.repeat==='all'&&!st.shuffle&&st.pool.length)return st.pool[0];
  return null;
 }
 function list(){
  const fwd=(!st.pending&&st.hpos>=0)?st.history.slice(st.hpos+1):[];
  const skip=new Set(fwd.concat(st.pinned));
  const upcoming=fwd.concat(st.pinned,st.order.slice(st.pos+1).filter(x=>!skip.has(x)));
  const past=st.order.slice(0,st.pos+1).filter(x=>x!==st.cur&&!fwd.includes(x));
  return{past,current:st.cur,upcoming};
 }
 function serialize(){
  return{v:1,pool:st.pool,order:st.order,pos:st.pos,skipped:[...st.skipped],pinned:st.pinned,
   history:st.history.slice(-500),recent:st.recent,shuffle:st.shuffle,repeat:st.repeat,cycle:st.cycle,cur:st.cur,ctx:st.ctx};
 }
 // восстановление: треки, которых больше нет, убираются; новые добавляются без дублей
 function restore(d,o){
  o=o||{};if(!d||d.v!==1)return false;
  const ok=o.lib?(id=>o.lib.has(id)):(()=>true);
  const keep=a=>uniq(Array.isArray(a)?a:[]).filter(ok);
  st.shuffle=!!d.shuffle;st.repeat=['off','all','one'].includes(d.repeat)?d.repeat:'off';
  st.cycle=d.cycle|0;st.ctx=String(d.ctx||'');
  st.recent=keep(d.recent).slice(-400);
  st.history=(Array.isArray(d.history)?d.history:[]).filter(ok).slice(-1000);
  st.pinned=keep(d.pinned);
  st.pool=keep(d.pool);st.poolSet=new Set(st.pool);
  const ord=Array.isArray(d.order)?d.order:[],p0=Math.min(Math.max(-1,d.pos|0),ord.length-1);
  const inPool=x=>st.poolSet.has(x);
  const bef=uniq(ord.slice(0,p0+1)).filter(inPool),seen=new Set(bef);
  const aft=uniq(ord.slice(p0+1)).filter(x=>inPool(x)&&!seen.has(x));
  st.order=bef.concat(aft);st.pos=bef.length-1;
  st.skipped=new Set(keep(d.skipped).filter(inPool));st.failed=new Set();
  st.cur=has(d.cur)&&ok(d.cur)?d.cur:null;
  st.seq=0;st.startedSeq=-1;st.endedSeq=-1;st.failStreak=0;
  const hi=st.cur!==null?st.history.lastIndexOf(st.cur):-1;
  if(hi>=0){st.hpos=hi;st.pending=false}else{st.hpos=st.history.length;st.pending=st.cur!==null}
  recompute();
  setPool(o.pool&&o.pool.length?o.pool.filter(ok):st.pool);   // добавит новые, уберёт лишние, уберёт дубли
  return true;
 }
 // проверка инвариантов (используется в тестах)
 function check(){
  const e=[];
  if(new Set(st.order).size!==st.order.length)e.push('дубли в order');
  if(st.order.some(x=>!st.poolSet.has(x)))e.push('в order есть трек вне пула');
  if(new Set(st.pinned).size!==st.pinned.length)e.push('дубли в pinned');
  if(st.pos<-1||st.pos>st.order.length-1)e.push('pos вне диапазона');
  const pass=new Set(st.order.slice(0,st.pos+1));
  if(pass.size!==st.passed.size||[...pass].some(x=>!st.passed.has(x)))e.push('passed != order[0..pos]');
  const want=st.pool.filter(x=>!st.skipped.has(x));
  if(st.shuffle&&(want.length!==st.order.length||want.some(x=>!st.order.includes(x))))e.push('order не покрывает пул');
  if(st.pending){if(st.hpos!==st.history.length)e.push('hpos при pending')}
  else if(st.cur!==null&&st.history[st.hpos]!==st.cur)e.push('history[hpos] != cur');
  return e;
 }
 return{
  start,next,prev,ended,fail,markStarted,jump,
  setPool,purge,pinNext,pinLast,dequeue,reshuffleUpcoming,
  setShuffle,setRepeat,setRecentLimit,setSmart,peek,list,serialize,restore,check,
  current:()=>st.cur,
  setListener:fn=>{listener=fn},
  get state(){return st}
 };
}
/* QUEUE-CORE:END */

/* LYRICS-CORE:BEGIN */
/*
  Разбор текстов песен: LRC с таймкодами ([мм:сс.xx], несколько меток на строку, [offset:], «улучшенный» LRC)
  и обычный текст. Чистая логика без DOM.
*/
function parseLyrics(text){
 text=String(text==null?'':text).replace(/\r\n?/g,'\n').replace(/^\uFEFF/,'');
 const ts=/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
 const metaRe=/^\s*\[(?:ar|ti|al|by|au|length|re|ve|la|#)\s*:[^\]]*\]\s*$/i;
 const offRe=/^\s*\[offset\s*:\s*([+-]?\d+)\s*\]\s*$/i;
 let offset=0,timed=0;const rows=[];
 for(const raw of text.split('\n')){
  if(metaRe.test(raw))continue;
  const om=raw.match(offRe);if(om){offset=parseInt(om[1],10)/1000;continue}
  const stamps=[];let m;ts.lastIndex=0;
  while((m=ts.exec(raw))!==null){
   const frac=m[3]?parseInt(m[3],10)/Math.pow(10,m[3].length):0;
   stamps.push(parseInt(m[1],10)*60+parseInt(m[2],10)+frac);
  }
  const body=raw.replace(ts,'').replace(/<\d+:\d+(?:[.:]\d+)?>/g,'').trim();
  rows.push({stamps,body});
  if(stamps.length)timed++;
 }
 if(timed>=2){
  const lines=[];
  for(const r of rows)for(const t of r.stamps)lines.push({t:Math.max(0,t-offset),text:r.body});
  lines.sort((a,b)=>a.t-b.t);
  return{synced:true,lines};
 }
 const lines=[];let blank=0;
 for(const r of rows){
  if(!r.body){blank++;continue}
  if(blank&&lines.length)lines.push({t:null,text:''});
  blank=0;lines.push({t:null,text:r.body});
 }
 return{synced:false,lines};
}
// индекс активной строки для позиции pos (секунды); -1 — ещё до первой строки
function lyricIndexAt(lines,pos){
 let lo=0,hi=lines.length-1,ans=-1;
 const p=pos+0.12;
 while(lo<=hi){const mid=(lo+hi)>>1;if(lines[mid].t<=p){ans=mid;lo=mid+1}else hi=mid-1}
 return ans;
}
/* LYRICS-CORE:END */

const NothCore={createPlayQueue,parseLyrics,lyricIndexAt};
if(typeof window!=='undefined')window.NothCore=NothCore;
if(typeof module!=='undefined'&&module.exports)module.exports=NothCore;
