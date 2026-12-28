// Needs a fresh database seeded with tests/seed.sh and the server on :3000.
const {JSDOM}=require('jsdom');const sleep=ms=>new Promise(r=>setTimeout(r,ms));const B='http://127.0.0.1:3000/';
(async()=>{const html=await (await fetch(B)).text();const store={};
const load=async()=>{const errs=[];const d=new JSDOM(html,{runScripts:'dangerously',url:B,pretendToBeVisual:true,beforeParse(w){w.fetch=(u,o)=>fetch(new URL(u,B),o);w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLMediaElement.prototype.pause=()=>{};for(const k in store)w.sessionStorage.setItem(k,store[k]);w.addEventListener('error',e=>errs.push(e.message))}});await sleep(1200);return{w:d.window,$:s=>d.window.document.querySelector(s),errs}};
const ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
let a=await load();a.$('#lu').value='admin';a.$('#lp').value='adminpass123';a.$('#lf').requestSubmit();await sleep(1200);
ok(a.$('#pos-camera-toggle'),'camera button present');a.$('.tile:not(:disabled)').click();a.$('.tile:not(:disabled)').click();const tot=a.$('#tot').textContent;
a.$('[data-t=stock]').click();a.$('[data-t=pos]').click();await sleep(1200);ok(a.$('#cart .pos-line')&&a.$('#tot').textContent===tot,'sale kept across quick tab switches, no stale page');
a.$('[data-t=stock]').click();await sleep(800);const save=()=>{for(let i=0;i<a.w.sessionStorage.length;i++){const k=a.w.sessionStorage.key(i);store[k]=a.w.sessionStorage.getItem(k)}};save();
let b=await load();ok(b.$('#nav button.on').dataset.t==='stock','reload returns to same tab');b.$('[data-t=pos]').click();await sleep(1200);ok(b.$('#tot').textContent===tot,'sale restored after reload');
ok(!a.errs.length&&!b.errs.length,'no script errors');
const s=b.w.document.createElement('select');for(let i=0;i<10;i++)s.add(new b.w.Option('Item '+i,i));b.$('#app').append(s);b.w.searchable(s);s.previousSibling.value='item 7';s.previousSibling.oninput();ok(s.options.length===1&&s.value==='7','list filter narrows choices');})();
