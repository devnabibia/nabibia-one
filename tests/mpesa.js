// End-to-end M-Pesa checks against a fake Daraja server on :3999. Run through tests/ui.sh.
const http=require('http'),{JSDOM}=require('jsdom');const sleep=ms=>new Promise(r=>setTimeout(r,ms));const B='http://127.0.0.1:3000/';let result,sent,n=0;
const mock=http.createServer((q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{let o={access_token:'t'};if(q.url.includes('processrequest')){sent=JSON.parse(b);o={ResponseCode:'0',CheckoutRequestID:'ws_'+(++n)}}if(q.url.includes('query'))o=result?{ResultCode:result,ResultDesc:'Cancelled by user'}:{errorCode:'500.001.1001'};r.end(JSON.stringify(o))})}).listen(3999,async()=>{
const html=await (await fetch(B)).text();const w=new JSDOM(html,{runScripts:'dangerously',url:B,pretendToBeVisual:true,beforeParse(w){w.fetch=(u,o)=>fetch(new URL(u,B),o);w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLMediaElement.prototype.pause=()=>{};w.confirm=()=>true}}).window;const $=s=>w.document.querySelector(s),ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
const H={'content-type':'application/json'},login=async(u,p)=>(await (await fetch(B+'login',{method:'POST',headers:H,body:JSON.stringify({username:u,password:p})})).json()).token;
const sell=async(t,extra)=>(await fetch(B+'sales',{method:'POST',headers:{...H,authorization:'Bearer '+t},body:JSON.stringify({payment_method:'mobile',lines:[{product_id:1,qty:2}],...extra})})).status;
const ct=await login('cash1','cashierpass1');ok(await sell(ct)===400&&await sell(ct,{mpesa_id:'made-up'})===400,'cashier cannot record unpaid mobile sale');
$('#lu').value='admin';$('#lp').value='adminpass123';$('#lf').requestSubmit();await sleep(1500);
const tile=[...w.document.querySelectorAll('.tile:not(:disabled)')][0];tile.click();tile.click();$('#pay').value='mobile';$('#pay').dispatchEvent(new w.Event('change'));
ok(!$('#mpesa-box').hidden,'phone box shown');$('#mpesa-phone').value='0712 345 678';
result='1032';$('#mpesa-send').click();await sleep(5000);ok($('#mpesa-note').textContent.startsWith('Not paid')&&$('#cart .pos-line'),'cancelled: sale not saved');
result=null;$('#mpesa-send').click();await sleep(5000);ok($('#cart .pos-line')&&!$('#rcpt').textContent,'pending: sale not saved');
result='0';await sleep(5000);ok($('#rcpt').textContent.includes('Receipt')&&!$('#cart .pos-line'),'paid: sale saved');ok(sent.PhoneNumber==='254712345678'&&Number.isInteger(sent.Amount),'request format');await sleep(1000);$('[data-t=reports]').click();await sleep(1500);const t=$('#mpesa-card')?.textContent||'';ok(/paid#\d+/.test(t)&&t.includes('failed'),'payments recorded and linked to sale');const cb=(t,code)=>fetch(B+'mpesa/callback?t='+t,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({Body:{stkCallback:{CheckoutRequestID:sent_id,CallbackMetadata:{Item:[{Name:'MpesaReceiptNumber',Value:code}]}}}})});
const sent_id='ws_'+n;await cb('wrong','FORGED');await cb(new URL(sent.CallBackURL).searchParams.get('t'),'QWE123');
w.sessionStorage.removeItem('x');result=null;const t2=[...w.document.querySelectorAll('.tile:not(:disabled)')][0];
$('[data-t=pos]').click();await sleep(1500);[...w.document.querySelectorAll('.tile:not(:disabled)')][0].click();[...w.document.querySelectorAll('.tile:not(:disabled)')][0].click();$('#pay').value='mobile';$('#pay').dispatchEvent(new w.Event('change'));await sleep(200);
$('#mpesa-phone').value='0712345678';$('#mpesa-send').click();await sleep(1000);$('#mpesa-stop').click();await sleep(4000);$('#chg').click();await sleep(1500);
result='0';const sale=$('#rcpt').textContent.match(/#(\d+?)20\d\d-/)[1];$('[data-t=reports]').click();await sleep(1500);$('[data-mp]').click();await sleep(2000);
$('[data-match]').previousElementSibling.value=sale;$('[data-match]').click();await sleep(2000);const c=$('#mpesa-card').textContent;
ok(c.includes('QWE123')&&!c.includes('FORGED'),'receipt code only from genuine callback');ok(c.includes('paid#'+sale),'manager matched payment to sale');process.exit()});

