/* ---------- POS ---------- */
// Kept between visits so the POS opens at once; refreshed in the background each time. Cleared on sign out.
let posCache=null,posLoad=0,stockSeq=0;
const byId=new Map(),byCode=new Map(),stockCache=new Map(),GRID_MAX=60;
function setProducts(list){prods=list;byId.clear();byCode.clear();for(const p of list){if(p.active){byCode.set(p.sku.toLowerCase(),p);if(p.barcode)byCode.set(p.barcode.toLowerCase(),p)}p.find=(p.name+' '+p.sku+' '+(p.barcode||'')).toLowerCase();byId.set(p.id,p)}}
function setStock(branch,rows){stockSeq++;const map=Object.fromEntries(rows.map(i=>[i.product_id,i.on_hand]));stockCache.set(branch,map);if(branch===activeBranch)stock=map}
async function fetchPos(quiet){
  const get=path=>api(path,{quiet});
  const branch=activeBranch,seq=stockSeq;
  // Stock is requested alongside everything else, on the assumption that the branch has not changed.
  const [p,branches,cu,tl,mine,inv]=await Promise.all([get('/products'),get('/branches'),get('/customers'),get('/till/current').catch(()=>({open:false})),get('/me'),get('/branches/'+branch+'/stock').catch(()=>null)]);
  let list=branches.filter(b=>b.active);
  // First load after sign-in starts at the user's default branch.
  const want=!posCache&&mine.branch_id?mine.branch_id:activeBranch;
  const use=list.some(b=>b.id===want)?want:list[0]?.id||1;
  let rows=use===branch?inv:null;
  if(!rows)rows=await get('/branches/'+use+'/stock');
  setProducts(p);custs=cu;branchList=list;activeBranch=use;
  // A sale or branch switch made meanwhile is newer than what was just fetched.
  if(seq===stockSeq)setStock(use,rows);
  posCache={token,till:tl};
}
const tillText=tl=>tl.open?'Till open since '+esc(tl.session.opened_at)+' (UTC)':'No open till (Shifts tab)';
const customerOptions=()=>'<option value="">Walk-in customer</option>'+custs.map(c=>'<option value="'+c.id+'">'+esc(c.name)+'</option>').join('');
async function pos(){
  const load=++posLoad,cached=posCache?.token===token;
  if(!cached){posCache=null;await fetchPos()}
  else if(!branchList.some(b=>b.id===activeBranch))activeBranch=branchList[0]?.id||1;
  if(load!==posLoad||!$('#nav button.on[data-t="pos"]'))return;
  stock=stockCache.get(activeBranch)||{};
  const tl=posCache.till;
  drawPos(tl);
  if(cached)fetchPos(true).then(()=>{
    if(load!==posLoad||!$('#grid'))return;
    $('#tillbar').innerHTML=tillText(posCache.till);
    const picked=$('#cust').value;$('#cust').innerHTML=customerOptions();$('#cust').value=picked;
    drawGrid();drawCart();drawHeldCarts();
  }).catch(e=>toast(e.message,1));
}
function drawPos(tl){
  V().innerHTML=
    '<div class="pos-top"><div><h2>Point of Sale</h2><p class="mut" id="tillbar">'+
    tillText(tl)+
    '</p></div><label class="pos-branch">Sales branch<select id="pos-branch">'+
    branchList.map(b=>'<option value="'+b.id+'" '+(b.id===activeBranch?'selected':'')+'>'+esc(b.name)+'</option>').join('')+
    '</select></label></div>'+
    '<div class="pos-layout"><section class="pos-products card"><div class="pos-search"><input id="q" placeholder="Search or scan" autocomplete="off"></div><div id="grid" class="grid"></div></section>'+
    '<section class="pos-checkout card"><div class="pos-cart-head"><h3>Sale</h3><div><button class="sm" id="hold-cart" type="button">Park</button> <button class="sm" id="clear-cart" type="button">Clear</button></div></div>'+
    '<div id="cart"></div><div class="pos-summary"><div class="row"><span>Subtotal</span><b id="subtotal">0.00</b></div>'+
    '<label>Discount<input id="disc" type="number" min="0" step="0.01" value="0"></label>'+
    '<div class="row"><span>Total due</span><b class="pos-total" id="tot">0.00</b></div></div>'+
    '<label>Customer<select id="cust">'+customerOptions()+'</select></label>'+
    '<label>Payment method<select id="pay"><option value="cash">Cash</option><option value="mobile">Mobile money</option><option value="card">Card</option>'+'<option value="credit">Credit sale</option>'+'</select></label>'+
    '<div id="cash-box"><label>Cash received<input id="cash-received" type="number" min="0" step="0.01" placeholder="Received"></label><div class="row"><span>Change due</span><b id="change-due">0.00</b></div></div>'+
    '<div id="mpesa-box" hidden><label>Customer phone<input id="mpesa-phone" type="tel" inputmode="tel" placeholder="07XX XXX XXX"></label><button class="pri" id="mpesa-send" type="button">Send M-Pesa prompt</button><p class="mut" id="mpesa-note" role="status"></p><button class="sm" id="mpesa-stop" type="button" hidden>Stop waiting</button></div>'+
    '<button class="pri" id="chg" type="button">Charge</button><div id="rcpt"></div>'+
    '<div class="pos-held"><div class="pos-cart-head"><h3>Parked sales</h3><span class="mut" id="held-count">0</span></div><div id="held-list"></div></div></section></div>';
  $('#pos-branch').onchange=async()=>{
    const select=$('#pos-branch'),nextBranch=+select.value,previousBranch=activeBranch;
    if(checkoutBusy||branchSwitchBusy){select.value=String(previousBranch);toast('Please wait',1);return}
    if(nextBranch===previousBranch)return;
    if(cart.length&&!confirm('Changing branches will clear the current sale. Park it first if you want to keep it. Continue?')){
      select.value=String(previousBranch);return;
    }
    branchSwitchBusy=true;select.disabled=true;
    try{
      const rows=await api('/branches/'+nextBranch+'/stock');
      activeBranch=nextBranch;setStock(nextBranch,rows);
      if(cart.length){cart=[];$('#disc').value='0';$('#cash-received').value='';}
      drawGrid();drawCart();
    }catch(e){select.value=String(previousBranch);toast(e.message,1)}
    finally{branchSwitchBusy=false;if($('#pos-branch'))select.disabled=false}
  };
  $('#q').oninput=()=>{clearTimeout(gridTimer);gridTimer=setTimeout(drawGrid,100)};
  $('#grid').onclick=e=>{const tile=e.target.closest('[data-id]');if(tile)addToCart(+tile.dataset.id)};
  $('#q').onkeydown=e=>{
    if(e.key!=='Enter')return;
    e.preventDefault();clearTimeout(gridTimer);
    const value=e.target.value.trim();if(!value)return;
    if(scanCode(value)){e.target.value='';if($('#grid').dataset.q)drawGrid()}
    else{e.target.select();drawGrid()}
  };
  $('#disc').oninput=drawCart;
  $('#cash-received').oninput=drawCashChange;
  $('#pay').onchange=()=>{$('#cash-box').hidden=$('#pay').value!=='cash';drawCashChange()};
  $('#hold-cart').onclick=holdCart;
  $('#clear-cart').onclick=()=>{if(!cart.length)return;cart=[];$('#disc').value='0';drawCart();$('#q').focus()};
  $('#chg').onclick=charge;
  installPosCamera();restoreDraft();setupMpesa();drawGrid();drawCart();drawHeldCarts();$('#q').focus();
  $('#disc').addEventListener('input',saveDraft);$('#cust').addEventListener('change',saveDraft);$('#pay').addEventListener('change',saveDraft);
}
function drawGrid(){
  if(!$('#grid'))return;
  const q=$('#q').value.toLowerCase(),shown=[];let more=false;
  $('#grid').dataset.q=q;
  for(const p of prods){
    if(!p.active||!p.find.includes(q))continue;
    if(shown.length===GRID_MAX){more=true;break}
    shown.push(p);
  }
  $('#grid').innerHTML=shown.map(p=>
    '<button class="tile" type="button" data-id="'+p.id+'" '+((stock[p.id]||0)>0?'':'disabled')+'><b>'+esc(p.name)+'</b><span>'+money(p.price_cents)+'</span><small>'+esc(p.sku)+' · '+(stock[p.id]||0)+' in stock</small></button>'
  ).join('')+(more?'<p class="mut">Search to see more</p>':shown.length?'':'<p class="mut">No products</p>');
}
// Adds the product for a scanned or typed code. A name works when it matches exactly one product.
function scanCode(value){
  const lower=value.toLowerCase();
  let hit=byCode.get(lower);
  if(!hit&&!/^\d{8,}$/.test(value)){const found=prods.filter(p=>p.active&&p.find.includes(lower));if(found.length===1)hit=found[0]}
  if(!hit){toast('No product matches '+value,1);beep(false);return false}
  const added=addToCart(hit.id);beep(added);return added;
}
let gridTimer,audio;
function beep(ok){
  try{
    audio=audio||new AudioContext();audio.resume();
    const o=audio.createOscillator(),g=audio.createGain();
    o.frequency.value=ok?1200:220;g.gain.value=0.08;o.connect(g).connect(audio.destination);
    o.start();o.stop(audio.currentTime+(ok?0.07:0.25));
  }catch(e){}
}
// Keeps scans working when the search box does not have focus. A scanner types much faster than a person.
let burst={text:'',at:0,field:null,before:''};
document.addEventListener('keydown',e=>{
  const q=$('#q');
  if(!q||!$('#grid')||e.ctrlKey||e.metaKey||e.altKey||e.target===q)return;
  const t=e.target,fast=e.timeStamp-burst.at<50;
  if(e.key.length===1){
    if(!t.matches('input,textarea')){if(e.key!==' ')q.focus();return}
    if(!fast||burst.field!==t)burst={text:'',at:0,field:t,before:t.value};
    burst.text+=e.key;burst.at=e.timeStamp;
  }else if(e.key==='Enter'&&fast&&burst.field===t&&burst.text.length>=4){
    e.preventDefault();
    t.value=burst.before;t.dispatchEvent(new Event('input'));
    scanCode(burst.text);burst.text='';q.focus();
  }
},true);
function addToCart(id){
  if(branchSwitchBusy||checkoutBusy){toast('Please wait, then scan again',1);return false}
  const product=prods.find(p=>p.id===id);if(!product)return;
  const line=cart.find(x=>x.id===id),next=(line?line.qty:0)+1;
  if(next>(stock[id]||0)){toast('Not enough stock for '+product.name,1);return false}
  if(line)line.qty=next;else cart.push({id:id,qty:1});
  drawCart();
  const row=$('#cart [data-qty="'+id+'"]')?.closest('.pos-line');
  if(row){row.classList.add('just-added');row.scrollIntoView({block:'nearest'})}
  return true;
}
function setCartQty(id,value){
  if(branchSwitchBusy||checkoutBusy)return toast('Please wait',1);
  const line=cart.find(x=>x.id===id);if(!line)return;
  const qty=Math.floor(Number(value));
  if(!Number.isFinite(qty)||qty<=0){cart=cart.filter(x=>x.id!==id);drawCart();return}
  if(qty>(stock[id]||0)){toast('Only '+(stock[id]||0)+' available in this branch',1);drawCart();return}
  line.qty=qty;drawCart();
}
function cartTotals(){
  const products=Object.fromEntries(cart.map(l=>[l.id,byId.get(l.id)]));
  const subtotal=cart.reduce((sum,line)=>sum+(products[line.id]?.price_cents||0)*line.qty,0);
  const discount=cents($('#disc')?.value||0);
  return {products:products,subtotal:subtotal,discount:discount,total:Math.max(0,subtotal-discount)};
}
function drawCart(){
  if(!$('#cart'))return;
  const totals=cartTotals();
  $('#cart').innerHTML=cart.map(line=>{
    const p=totals.products[line.id];if(!p)return '';
    return '<div class="pos-line"><div class="pos-line-name"><b>'+esc(p.name)+'</b><small>'+esc(p.sku)+' · '+money(p.price_cents)+' each</small></div>'+
      '<div class="pos-line-controls"><button class="sm" type="button" data-minus="'+line.id+'" aria-label="Decrease quantity">−</button>'+
      '<input class="pos-qty" type="number" min="1" max="'+(stock[line.id]||0)+'" step="1" value="'+line.qty+'" data-qty="'+line.id+'" aria-label="Quantity for '+esc(p.name)+'">'+
      '<button class="sm" type="button" data-plus="'+line.id+'" aria-label="Increase quantity">+</button>'+
      '<b class="pos-line-total">'+money(p.price_cents*line.qty)+'</b><button class="sm pos-remove" type="button" data-remove="'+line.id+'">Remove</button></div></div>';
  }).join('')||'<p class="mut pos-empty">Cart is empty</p>';
  $('#subtotal').textContent=money(totals.subtotal);
  $('#tot').textContent=money(totals.total);
  document.querySelectorAll('[data-plus]').forEach(b=>b.onclick=()=>addToCart(+b.dataset.plus));
  document.querySelectorAll('[data-minus]').forEach(b=>b.onclick=()=>setCartQty(+b.dataset.minus,(cart.find(x=>x.id===+b.dataset.minus)?.qty||1)-1));
  document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{cart=cart.filter(x=>x.id!==+b.dataset.remove);drawCart()});
  document.querySelectorAll('[data-qty]').forEach(input=>input.onchange=()=>setCartQty(+input.dataset.qty,input.value));
  drawCashChange();saveDraft();
}
function drawCashChange(){
  if(!$('#change-due'))return;
  const total=cartTotals().total,received=cents($('#cash-received')?.value||0);
  $('#change-due').textContent=money(Math.max(0,received-total));
}
function holdCart(){
  if(branchSwitchBusy)return toast('Please wait',1);
  if(!cart.length)return toast('Cart is empty',1);
  const id=Date.now();
  heldCarts.push({id:id,branch_id:activeBranch,lines:cart.map(x=>({id:x.id,qty:x.qty})),customer_id:$('#cust').value,discount:$('#disc').value,payment:$('#pay').value});
  saveHeldCarts();cart=[];$('#disc').value='0';$('#cash-received').value='';drawCart();drawHeldCarts();toast('Sale parked');
}
function drawHeldCarts(){
  if(!$('#held-list'))return;
  $('#held-count').textContent=String(heldCarts.length);
  $('#held-list').innerHTML=heldCarts.map((held,index)=>{
    const total=held.lines.reduce((sum,line)=>sum+(prods.find(p=>p.id===line.id)?.price_cents||0)*line.qty,0)-cents(held.discount||0);
    return '<div class="pos-held-row"><span><b>Parked sale '+(index+1)+'</b><small>'+held.lines.length+' product line(s) · '+money(Math.max(0,total))+'</small></span>'+
      '<button class="sm" type="button" data-resume="'+held.id+'">Resume</button></div>';
  }).join('')||'<p class="mut">No parked sales.</p>';
  document.querySelectorAll('[data-resume]').forEach(b=>b.onclick=async()=>{
    if(checkoutBusy||branchSwitchBusy){toast('Please wait',1);return}
    if(cart.length&&!confirm('Replace the current sale with this parked sale? Park the current sale first to keep it.'))return;
    const held=heldCarts.find(x=>x.id===+b.dataset.resume);if(!held)return;
    const branch=$('#pos-branch'),previousBranch=activeBranch;
    branchSwitchBusy=true;if(branch)branch.disabled=true;
    let inventory;
    try{inventory=await api('/branches/'+held.branch_id+'/stock');}
    catch(e){if(branch)branch.value=String(previousBranch);toast(e.message,1);return}
    finally{branchSwitchBusy=false;if(branch)branch.disabled=false}
    activeBranch=held.branch_id;setStock(activeBranch,inventory);
    if(branch)branch.value=String(activeBranch);
    const rows=held.lines.filter(line=>prods.some(p=>p.id===line.id)).map(line=>({id:line.id,qty:Math.min(line.qty,stock[line.id]||0)})).filter(line=>line.qty>0);
    cart=rows;$('#cust').value=held.customer_id||'';$('#disc').value=held.discount||'0';$('#pay').value=held.payment||'cash';
    $('#cash-box').hidden=$('#pay').value!=='cash';$('#cash-received').value='';
    heldCarts=heldCarts.filter(x=>x.id!==held.id);saveHeldCarts();drawCart();drawHeldCarts();
    if(rows.length!==held.lines.length)toast('Unavailable items removed',1);
  });
}
async function charge(){
  if(checkoutBusy||branchSwitchBusy)return;
  if(!cart.length)return toast('Cart is empty',1);
  const totals=cartTotals();
  if(totals.discount<0||totals.discount>totals.subtotal)return toast('Discount is too high',1);
  if($('#pay').value==='cash'&&cents($('#cash-received').value||0)<totals.total)return toast('Not enough cash',1);
  if($('#pay').value==='credit'&&!$('#cust').value)return toast('Choose a customer',1);
  const paid=mpesaPaid(),mpesaId=paid&&$('#pay').value==='mobile'&&paid.amount===totals.total?paid.id:null;
  const button=$('#chg');checkoutBusy=true;button.disabled=true;button.textContent='Saving…';
  try{
    const receipt=await api('/sales',{method:'POST',body:{
      customer_id:$('#cust').value?+$('#cust').value:null,
      branch_id:activeBranch,payment_method:$('#pay').value,discount_cents:totals.discount,mpesa_id:mpesaId,
      lines:cart.map(line=>({product_id:line.id,qty:line.qty}))
    }});
    if(receipt.replayed)toast('Already saved: receipt #'+receipt.id+'. No second sale was made.');
    const customerName=$('#cust').value?$('#cust').selectedOptions[0].text:'';
    const productNames=Object.fromEntries(prods.map(p=>[p.id,p.name]));
    const cashReceived=$('#pay').value==='cash'?cents($('#cash-received').value||0):totals.total;
    const change=Math.max(0,cashReceived-receipt.total_cents);
    cart=[];$('#disc').value='0';$('#cash-received').value='';
    if(!receipt.replayed)for(const line of receipt.lines)stock[line.product_id]=Math.max(0,(stock[line.product_id]||0)-line.qty);
    stockSeq++;
    drawCart();$('#q').value='';drawGrid();$('#q').focus();
    if(mpesaId){sessionStorage.removeItem(mpesaKey()+'_paid');mpesaButtons()}
    $('#rcpt').innerHTML='<div class="rcpt"><h3>Nabibia One · Receipt #'+receipt.id+'</h3>'+
      '<p class="mut">'+esc(receipt.created_at)+' · '+esc(receipt.payment_method)+'</p>'+(customerName?'<p>Customer: '+esc(customerName)+'</p>':'')+
      receipt.lines.map(line=>'<div class="row"><span>'+esc(productNames[line.product_id]||('Product '+line.product_id))+' × '+line.qty+'</span><b>'+money(line.qty*line.unit_price_cents)+'</b></div>').join('')+
      '<div class="row"><span>Subtotal</span><b>'+money(receipt.subtotal_cents)+'</b></div>'+
      '<div class="row"><span>Discount</span><b>−'+money(receipt.discount_cents)+'</b></div>'+
      '<div class="total"><span>'+(receipt.payment_method==='credit'?'Amount due':'Total paid')+'</span><b>'+money(receipt.total_cents)+'</b></div>'+
      (receipt.payment_method==='cash'?'<div class="row"><span>Cash received</span><b>'+money(cashReceived)+'</b></div><div class="row"><span>Change</span><b>'+money(change)+'</b></div>':'')+
      '<button class="sm noprint" id="prt" type="button">Print receipt</button></div>';
    $('#prt').onclick=()=>window.print();toast('Sale saved');
    const soldAt=activeBranch,seq=stockSeq;
    api('/branches/'+soldAt+'/stock',{quiet:true}).then(rows=>{if(seq===stockSeq){setStock(soldAt,rows);drawGrid()}}).catch(()=>{});
  }catch(e){toast(e.message,1)}
  finally{checkoutBusy=false;if($('#chg')){ $('#chg').disabled=false;$('#chg').textContent='Charge';mpesaButtons()}}
}

// M-Pesa prompt: the sale is saved only after Safaricom reports the payment.
let mpesaOn=false,mpesaRun=0,mpesaWaiting=false;
const mpesaKey=()=>draftKey()+'_mpesa';
function mpesaLock(on){
  mpesaWaiting=checkoutBusy=on;
  for(const s of ['#cart','.pos-summary','#cust','#pay','#hold-cart','#clear-cart','#chg','#mpesa-send','#mpesa-phone','#held-list']){const el=$(s);if(el)el.inert=on}
  if($('#mpesa-stop'))$('#mpesa-stop').hidden=!on;
}
function setupMpesa(){
  $('#pay').addEventListener('change',mpesaButtons);
  $('#mpesa-send').onclick=sendPrompt;
  $('#mpesa-stop').onclick=()=>{
    if(!confirm('The customer may still pay. Check for the M-Pesa message before asking again. Stop waiting?'))return;
    mpesaRun++;sessionStorage.removeItem(mpesaKey());mpesaLock(false);$('#mpesa-note').textContent='Stopped. Check the M-Pesa message before charging again.';
  };
  api('/mpesa/config',{quiet:true}).then(r=>{
    mpesaOn=r.enabled;mpesaButtons();
    let p;try{p=JSON.parse(sessionStorage.getItem(mpesaKey()))}catch(e){}
    if(p&&$('#mpesa-box'))waitForPayment(p);
  }).catch(()=>{});
}
async function sendPrompt(){
  if(checkoutBusy||branchSwitchBusy)return;
  const totals=cartTotals();
  if(!cart.length)return toast('Cart is empty',1);
  if(totals.discount<0||totals.discount>totals.subtotal)return toast('Discount is too high',1);
  mpesaLock(true);$('#mpesa-note').textContent='Sending…';
  try{
    const r=await api('/mpesa/prompt',{method:'POST',body:{phone:$('#mpesa-phone').value,amount_cents:totals.total}});
    const p={id:r.id,amount:totals.total};sessionStorage.setItem(mpesaKey(),JSON.stringify(p));waitForPayment(p);
  }catch(e){mpesaLock(false);$('#mpesa-note').textContent=e.message;toast(e.message,1)}
}
async function waitForPayment(p){
  const run=++mpesaRun,note=m=>{if($('#mpesa-note'))$('#mpesa-note').textContent=m};
  mpesaLock(true);note('Ask the customer to enter their M-Pesa PIN. Waiting…');
  for(let i=0;run===mpesaRun&&token;i++){
    await new Promise(r=>setTimeout(r,4000));
    let r;try{r=await api('/mpesa/status/'+encodeURIComponent(p.id),{quiet:true})}catch(e){r={status:'pending'}}
    if(run!==mpesaRun||!token)return;
    if(r.status==='pending'){if(i===20)note('Still no answer. Ask the customer whether they got an M-Pesa message.');continue}
    sessionStorage.removeItem(mpesaKey());mpesaLock(false);
    if(r.status!=='paid'){note('Not paid: '+(r.message||'request failed'));return toast('M-Pesa payment failed',1)}
    if($('#pay').value!=='mobile'||cartTotals().total!==p.amount){note('PAID '+money(p.amount)+', but the sale changed. Check it before recording.');return}
    note('Payment received.');sessionStorage.setItem(mpesaKey()+'_paid',JSON.stringify(p));await charge();
    if(cart.length)note('PAID, but the sale was not saved. Press "Save paid sale". Do not prompt again.');
    return;
  }
}
function mpesaPaid(){try{return JSON.parse(sessionStorage.getItem(mpesaKey()+'_paid'))}catch(e){return null}}
// Cashiers record a mobile sale only once it is paid; managers may also record it by hand.
function mpesaButtons(){
  if(!$('#mpesa-box'))return;
  const on=mpesaOn&&$('#pay').value==='mobile',paid=on&&!!mpesaPaid();
  $('#mpesa-box').hidden=!on;
  $('#chg').hidden=on&&!paid&&!isMgr();
  $('#chg').textContent=!on?'Charge':paid?'Save paid sale':'Record payment without prompt';
}
