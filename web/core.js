const $=s=>document.querySelector(s), V=()=>$('#view');
// Which business this tab is signed in to; blank means the main one.
let biz=sessionStorage.getItem('b')??new URLSearchParams(location.search).get('b')??localStorage.getItem('b')??'';
const realFetch=window.fetch.bind(window);
window.fetch=(path,o={})=>realFetch(path,{...o,headers:{...o.headers,...(biz?{'x-business':biz}:{})}});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>(c/100).toFixed(2), cents=v=>Math.round((parseFloat(v)||0)*100);
const rank={cashier:1,manager:2,admin:3};
let token=sessionStorage.getItem('t'), role=sessionStorage.getItem('r'), user=sessionStorage.getItem('u');
let prods=[], stock={}, cart=[], poLines=[], custs=[], branchList=[], activeBranch=1, heldCarts=[], checkoutBusy=false, branchSwitchBusy=false;
const heldCartKey=()=> 'nabibia_one_held_carts_'+(biz?biz+'_':'')+(user||'guest');
function saveHeldCarts(){
  try{sessionStorage.setItem(heldCartKey(),JSON.stringify(heldCarts));}
  catch(e){toast('Could not save parked sale',1);}
}
function loadHeldCarts(){
  try{
    const parsed=JSON.parse(sessionStorage.getItem(heldCartKey())||'[]');
    heldCarts=Array.isArray(parsed)?parsed.filter(h=>h&&Number.isSafeInteger(h.id)&&Number.isSafeInteger(h.branch_id)&&Array.isArray(h.lines)&&h.lines.every(l=>Number.isSafeInteger(l.id)&&Number.isSafeInteger(l.qty)&&l.qty>0)):[];
  }catch(e){heldCarts=[];}
}
const isMgr=()=>rank[role]>=2;

function toast(m,bad){const d=document.createElement('div');d.className='toast'+(bad?' bad':'');d.textContent=m;$('#toasts').append(d);setTimeout(()=>d.remove(),bad?6000:3000)}
// A POST that got no clear answer keeps its key for 2 minutes, so pressing the button again cannot record it twice.
const pending=new Map();
let waiting=0;
function busy(n){waiting+=n;document.body.classList.toggle('loading',waiting>0)}
async function api(path,o={}){
  const method=o.method||'GET',body=o.body?JSON.stringify(o.body):undefined,sig=method==='POST'?token+path+body:null;
  let retry=sig&&pending.get(sig);
  if(sig&&(!retry||Date.now()-retry.at>120000)){retry={at:Date.now(),key:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')};pending.set(sig,retry)}
  const btn=method!=='GET'&&document.activeElement?.closest?.('button');
  if(btn){btn.disabled=true;btn.classList.add('busy')}
  if(!o.quiet)busy(1);
  let r,j;
  try{
  r=await fetch(path,{method,headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(retry?{'Idempotency-Key':retry.key}:{})},body});
  if(sig&&r.status<500)pending.delete(sig);
  j=await r.json().catch(()=>({}));
  }catch(e){throw new Error('No connection. Try again.')}
  finally{if(!o.quiet)busy(-1);if(btn){btn.disabled=false;btn.classList.remove('busy')}}
  if(r.status===401&&token){signOut();throw new Error('Session expired, please sign in')}
  if(!r.ok)throw new Error(j.error||r.statusText);
  return j;
}
async function loginRequest(body){
  const r=await fetch('/login',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json().catch(()=>({}));
  if(r.status===401)throw new Error('Username or password is incorrect');
  if(!r.ok)throw new Error(j.error||r.statusText);
  return j;
}
function signOut(){mpesaRun++;mpesaWaiting=checkoutBusy=false;stopPosCamera();posCache=null;stockCache.clear();token=role=user=null;sessionStorage.clear();cart=[];loginView()}

function loginView(){
  $('#app').innerHTML=`<div class="login-layout"><section class="login-hero" aria-label="TradeCore introduction"><div class="brand-lockup login-brand"><span class="brand-mark" aria-hidden="true">T</span><span class="brand-name"><strong>TradeCore</strong></span></div><h1>Know your stock.<span>Grow your business.</span></h1></section><div class="card login"><h3>Sign in</h3><form id="lf">
  <label>Business code<input id="lb" autocomplete="organization" autocapitalize="none" placeholder="leave blank for main"></label>
  <label>Email or username<input id="lu" autocomplete="username" required></label>
  <label>Password<input id="lp" type="password" autocomplete="current-password" required></label>
  <button class="pri">Sign in</button></form>
  <p><button type="button" class="sm" id="forgot-open">Forgot password?</button></p>
  <form id="forgot-form" hidden><label>Email address<input id="forgot-email" type="email" autocomplete="email" required></label><button class="pri">Send reset link</button></form>
  <p><button type="button" class="sm" id="ar">Admin password recovery</button></p>
  <form id="arf" hidden><label>Recovery token<input id="art" type="password" autocomplete="off" required></label><label>New admin password<input id="arp" type="password" minlength="10" autocomplete="new-password" required></label><button class="pri">Reset admin password</button></form>
  <p class="brand-footer">developed by <b>Nabibia Systems</b></p></div></div>`;
  $('#forgot-open').onclick=()=>{$('#forgot-form').hidden=!$('#forgot-form').hidden};
  $('#forgot-form').onsubmit=async e=>{e.preventDefault();const b=$('#forgot-form button');b.disabled=true;b.textContent='Sending...';try{const r=await fetch('/password/forgot',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:$('#forgot-email').value.trim()})});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Could not send reset email');toast(j.message||'If that email belongs to an active account, a reset link has been sent.');$('#forgot-form').reset()}catch(x){toast(x.message,1)}finally{b.disabled=false;b.textContent='Send reset link'}};
  $('#ar').onclick=()=>{$('#arf').hidden=!$('#arf').hidden};
  $('#arf').onsubmit=async e=>{e.preventDefault();const b=$('#arf button');b.disabled=true;b.textContent='Resetting...';try{const r=await fetch('/admin/recovery',{method:'POST',headers:{'content-type':'application/json','x-admin-recovery-token':$('#art').value},body:JSON.stringify({password:$('#arp').value})});const j=await r.json().catch(()=>({}));if(r.status===401)throw new Error('Recovery is not enabled, or the token is wrong or already used');if(!r.ok)throw new Error(j.error||'Recovery failed');$('#arf').reset();$('#arf').hidden=true;toast('Admin password reset. Remove ADMIN_RECOVERY_TOKEN from Render now.')}catch(x){toast(x.message,1)}finally{b.disabled=false;b.textContent='Reset admin password'}};
  const resetToken=new URLSearchParams(location.search).get('reset');
  if(resetToken){$('#lf').hidden=true;$('#forgot-open').hidden=true;$('#forgot-form').hidden=true;$('#ar').hidden=true;$('#arf').hidden=true;const form=document.createElement('form');form.className='card';form.innerHTML='<h3>Choose a new password</h3><label>New password (10+)<input id="reset-password" type="password" minlength="10" required></label><button class="pri">Reset password</button>';$('#lf').insertAdjacentElement('afterend',form);form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button');b.disabled=true;b.textContent='Resetting...';try{const res=await fetch('/password/reset',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:resetToken,password:$('#reset-password').value})});const j=await res.json().catch(()=>({}));if(!res.ok)throw new Error(j.error||'Reset link is invalid or expired');history.replaceState({},'',location.pathname);toast('Password updated. Sign in.');form.remove();$('#lf').hidden=false;$('#forgot-open').hidden=false}catch(x){toast(x.message,1)}finally{b.disabled=false;b.textContent='Reset password'}}}
  $('#lb').value=biz;
  $('#lb').oninput=()=>{biz=$('#lb').value.trim().toLowerCase()};
  $('#lu').focus();
  $('#lf').onsubmit=async e=>{e.preventDefault();const u=$('#lu').value,p=$('#lp').value,b=$('#lf button');b.disabled=true;b.textContent='Signing in...';try{const r=await loginRequest({username:u.trim(),password:p});finishLogin(r,u.trim())}catch(x){toast(x.message,1)}finally{b.disabled=false;b.textContent='Sign in'}};
}
function finishLogin(r,u){
  token=r.token;role=r.role;user=u;
  sessionStorage.setItem('b',biz);localStorage.setItem('b',biz);sessionStorage.setItem('t',token);sessionStorage.setItem('r',role);sessionStorage.setItem('u',user);
  sessionStorage.removeItem('tab');appView('pos');
}

const tabs=[['dash','Overview',2,dash],['pos','POS',1,pos],['tx','Transactions',1,transactions],['till','Shifts',1,till],['stock','Stock',1,stockV],['branches','Branches',2,branchesV],['buy','Purchasing',2,buy],['expenses','Expenses',2,expensesV],['ret','Returns',2,ret],['contacts','Contacts',2,contacts],['reports','Reports',2,reportsV],['users','Users',3,usersV],['audit','Audit',3,auditV],['acct','Account',1,acct]];
function appView(initialTab='pos'){
  loadHeldCarts();
  $('#app').innerHTML=`<header><div class="brand-lockup"><span class="brand-mark" aria-hidden="true">T</span><span class="brand-name"><strong>TradeCore</strong></span></div><nav id="nav" aria-label="Main navigation"></nav><span class="who">${esc(user)} · ${esc(role)}</span><button class="ghost" id="out" type="button">Sign out</button></header><main id="view"></main><footer class="brand-footer">developed by <b>Nabibia Systems</b></footer>`;
  $('#nav').innerHTML=tabs.filter(t=>rank[role]>=t[2]).map(t=>`<button data-t="${t[0]}">${t[1]}</button>`).join('');
  document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>show(b.dataset.t));
  $('#out').onclick=()=>{api('/logout',{method:'POST'}).catch(()=>{});signOut()};
  if(role==='admin'&&!biz)api('/me',{quiet:true}).then(me=>{
    if(!me.platform_owner||$('#platform-link'))return;
    const a=document.createElement('a');a.id='platform-link';a.href='/platform';a.textContent='Platform owner';$('#nav').append(a);
  }).catch(()=>{});
  show(initialTab);
}
let currentTab,showSeq=0;
async function show(t){
  if(mpesaWaiting)return toast('Waiting for M-Pesa. Stop waiting first.',1);
  const seq=++showSeq;currentTab=t;stopPosCamera();sessionStorage.setItem('tab',t);
  document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));
  const view=$('#view');view?.classList.add('switching');
  let error;
  const draw=tabs.find(x=>x[0]===t)[3];
  // fetch() throws TypeError when the server cannot be reached: wait a moment and try once more.
  const offline=e=>e instanceof TypeError&&/fetch|network|load failed/i.test(e.message);
  try{await draw()}catch(e){
    error=e;
    if(offline(e)&&seq===showSeq){await new Promise(r=>setTimeout(r,2500));try{if(seq===showSeq){await draw();error=null}}catch(again){error=again}}
  }
  // A slower, older tab may have drawn over the one picked since: draw the picked one again.
  if(seq!==showSeq){if(t!==currentTab&&token)return show(currentTab);return}
  view?.classList.remove('switching');
  if(error&&token&&view){
    view.innerHTML='<div class="card"><h3>This page did not load</h3><p class="mut">'+esc(offline(error)?'Cannot reach the server. Check your internet connection, then try again.':error.message)+'</p><button class="sm" type="button" id="retry">Try again</button></div>';
    $('#retry').onclick=()=>show(t);
  }
}
function startTab(){const t=sessionStorage.getItem('tab');return tabs.some(x=>x[0]===t&&rank[role]>=x[2])?t:'pos'}

// The unfinished sale survives tab changes and page reloads.
const draftKey=()=>heldCartKey()+'_draft';
function saveDraft(){
  if(!$('#cart'))return;
  sessionStorage.setItem(draftKey(),JSON.stringify({branch:activeBranch,cart,discount:$('#disc').value,customer:$('#cust').value,payment:$('#pay').value}));
}
function restoreDraft(){
  let d;try{d=JSON.parse(sessionStorage.getItem(draftKey()))}catch(e){}
  if(!d||d.branch!==activeBranch||!Array.isArray(d.cart))return;
  cart=d.cart.filter(l=>byId.get(l.id));
  $('#disc').value=d.discount||'0';$('#cust').value=d.customer||'';$('#pay').value=d.payment||'cash';
  $('#cash-box').hidden=$('#pay').value!=='cash';
}

