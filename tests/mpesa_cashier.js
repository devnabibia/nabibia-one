// End-to-end M-Pesa checks against a fake Daraja server on :3999. Run through tests/ui.sh.
const http=require('http'),{JSDOM}=require('jsdom');const sleep=ms=>new Promise(r=>setTimeout(r,ms));const B='http://127.0.0.1:3000/';let result,sent,n=0;
const mock=http.createServer((q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{let o={access_token:'t'};if(q.url.includes('processrequest')){sent=JSON.parse(b);o={ResponseCode:'0',CheckoutRequestID:'ws_'+(++n)}}if(q.url.includes('query'))o=result?{ResultCode:result,ResultDesc:'Cancelled by user'}:{errorCode:'500.001.1001'};r.end(JSON.stringify(o))})}).listen(3999,async()=>{
const html=await (await fetch(B)).text();const w=new JSDOM(html,{runScripts:'dangerously',url:B,pretendToBeVisual:true,beforeParse(w){w.fetch=(u,o)=>fetch(new URL(u,B),o);w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLMediaElement.prototype.pause=()=>{};w.confirm=()=>true}}).window;const $=s=>w.document.querySelector(s),ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
const H={'content-type':'application/json'},login=async(u,p)=>(await (await fetch(B+'login',{method:'POST',headers:H,body:JSON.stringify({username:u,password:p})})).json()).token;
const sell=async(t,extra)=>(await fetch(B+'sales',{method:'POST',headers:{...H,authorization:'Bearer '+t},body:JSON.stringify({payment_method:'mobile',lines:[{product_id:1,qty:2}],...extra})})).status;
const ct=await login('cash1','cashierpass1');ok(await sell(ct)===400&&await sell(ct,{mpesa_id:'made-up'})===400,'cashier cannot record unpaid mobile sale');
$('#lu').value='cash1';$('#lp').value='cashierpass1';$('#lf').requestSubmit();await sleep(1500);
const t=w.document.querySelector('.tile:not(:disabled)');t.click();t.click();$('#pay').value='mobile';$('#pay').dispatchEvent(new w.Event('change'));
ok($('#chg').hidden&&!$('#mpesa-box').hidden,'cashier has no manual record button');$('#mpesa-phone').value='0712345678';result='0';$('#mpesa-send').click();await sleep(6000);
ok($('#rcpt').textContent.includes('Receipt')&&!$('#cart .pos-line'),'cashier prompt saves the sale');process.exit()});
