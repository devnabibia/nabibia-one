// Owner panel checks. Run through tests/ui.sh.
const {JSDOM}=require('jsdom');const sleep=ms=>new Promise(r=>setTimeout(r,ms));const B='http://127.0.0.1:3000/';
(async()=>{const html=await (await fetch(B+'platform')).text();const w=new JSDOM(html,{runScripts:'dangerously',url:B+'platform',pretendToBeVisual:true,beforeParse(w){w.fetch=(u,o)=>fetch(new URL(u,B),o)}}).window,$=s=>w.document.querySelector(s),ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
const signin=async p=>{$('#ou').value='nangendodennis@gmail.com';$('#op').value=p;$('#of').requestSubmit();await sleep(1500)};
$('#ou').value='owner';$('#op').value='OwnerPass#2026x';$('#of').requestSubmit();await sleep(1500);ok(!$('#cs'),'other names are refused');
await signin('OwnerPass#2026x');ok($('#cs'),'panel opens');
$('#n1').value='Shop Two';$('#n2').value='shop2';$('#n3').value='Boss@Shop2.co.ke';$('#nc').requestSubmit();await sleep(4000);
const row=$('[data-row="shop two shop2"]');ok(row&&row.children[3].textContent==='1'&&row.children[4].textContent==='0','new client with usage counts');ok($('#app').textContent.includes('client.create'),'activity listed');
const link=$('#invite-note').textContent.split(': ')[1];ok(link&&link.includes('b=shop2&reset='),'invite link given when email is not set up');
const u=new URL(link);const g=new JSDOM(html,{runScripts:'dangerously',url:B+u.search,pretendToBeVisual:true,beforeParse(x){x.fetch=(a,o)=>fetch(new URL(a,B),o)}}).window;await sleep(800);
g.document.querySelector('#reset-password').value='ShopTwoPass#123';g.document.querySelector('#reset-password').closest('form').requestSubmit();await sleep(2000);
const byEmail=await fetch(B+'login',{method:'POST',headers:{'content-type':'application/json','x-business':'shop2'},body:JSON.stringify({username:'boss@shop2.co.ke',password:'ShopTwoPass#123'})});ok(byEmail.status===200,'customer sets password and signs in with email');
const bill=async d=>{$('#b1').value='shop2';$('#b2').value='Monthly';$('#b3').value=d;$('#bill-client').requestSubmit();await sleep(1500);return (await fetch(B+'login',{method:'POST',headers:{'content-type':'application/json','x-business':'shop2'},body:JSON.stringify({username:'admin',password:'ShopTwoPass#123'})}))};
let r=await bill('2020-01-01');ok(r.status===403&&(await r.json()).error.startsWith('subscription expired')&&$('[data-row="shop two shop2"]').textContent.includes('expired'),'expired client is suspended');
r=await bill('2099-01-01');ok(r.status===200,'renewed client can sign in');
$('#p0').value='wrong-password';$('#p1').value='NewOwnerPass#2026';$('#op-form').requestSubmit();await sleep(1500);ok($('#cs'),'wrong current password refused');
$('#p0').value='OwnerPass#2026x';$('#op-form').requestSubmit();await sleep(1500);await signin('NewOwnerPass#2026');ok($('#cs'),'password changed');process.exit()})();
