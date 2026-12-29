/* ---------- Stock ---------- */
async function stockV(){
  const [branches,pr,movements]=await Promise.all([api('/branches'),isMgr()?api('/products'):Promise.resolve([]),isMgr()?api('/inventory/movements'):Promise.resolve([])]);
  branchList=branches.filter(b=>b.active);
  const initialBranch=branchList[0]?.id||1;
  let inv=await api('/branches/'+initialBranch+'/stock');
  const stockTable=rows=>{
    const low=rows.filter(i=>i.on_hand<=i.reorder_level).length;
    return `<div class="stats"><div class="stat"><span>Products listed</span><b>${rows.length}</b></div><div class="stat"><span>At or below reorder level</span><b>${low}</b></div></div>
      <div class="cols"><label>Find a product<input id="stock-search" type="search" placeholder="Search name or SKU"></label><label style="display:flex;align-items:center;gap:8px"><input id="stock-low-only" type="checkbox" style="width:auto">Show low stock only</label></div><div id="stock-rows"></div>`;
  };
  const drawStockRows=rows=>{
    const q=$('#stock-search').value.trim().toLowerCase(),lowOnly=$('#stock-low-only').checked;
    const filtered=rows.filter(i=>(!lowOnly||i.on_hand<=i.reorder_level)&&(!q||(i.name+' '+i.sku).toLowerCase().includes(q)));
    $('#stock-rows').innerHTML=`<table><tr><th>SKU</th><th>Product</th><th class="num">On hand</th><th class="num">Reorder at</th></tr>`+
      (filtered.map(i=>`<tr class="${i.on_hand<=i.reorder_level?'low':''}"><td>${esc(i.sku)}</td><td>${esc(i.name)}</td><td class="num">${i.on_hand}</td><td class="num">${i.reorder_level}</td></tr>`).join('')||'<tr><td colspan="4" class="mut">No matching products</td></tr>')+`</table>`;
  };
  const renderStock=rows=>{$('#stock-table').innerHTML=stockTable(rows);$('#stock-search').oninput=()=>drawStockRows(rows);$('#stock-low-only').onchange=()=>drawStockRows(rows);drawStockRows(rows)};
  let h=`<div class="card"><label>Stock branch<select id="stock-branch">${branchList.map(b=>`<option value="${b.id}" ${b.id===initialBranch?'selected':''}>${esc(b.name)}</option>`).join('')}</select></label><div id="stock-table"></div></div>`;
  if(isMgr())h+=`<div class="cols"><form class="card" id="pf"><h3>New product</h3>
    <label>SKU<input id="p1" required></label><label>Name<input id="p2" required></label>
    <label>Price<input id="p3" type="number" step="0.01" min="0" required></label>
    <label>Reorder level<input id="p4" type="number" min="0" value="0"></label>
    <label>Barcode<input id="p5"></label><button class="pri">Add product</button></form>
    <form class="card" id="af"><h3>Adjust stock</h3>
    <label>Branch<select id="a0">${branchList.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
    <label>Product<select id="a1">${pr.filter(p=>p.active).map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <label>Quantity (− removes)<input id="a2" type="number" step="1" required></label>
    <label>Note<input id="a3"></label><button class="pri">Apply</button></form>
    <form class="card" id="ef"><h3>Edit product</h3>
    <label>Product<select id="e1">${pr.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <label>Name<input id="e2" required></label><label>Price<input id="e3" type="number" step="0.01" min="0" required></label>
    <label>Reorder level<input id="e4" type="number" min="0"></label><label>Barcode<input id="e5"></label>
    <label><input id="e6" type="checkbox" style="width:auto"> Active (sellable)</label><button class="pri">Save changes</button></form></div>`;
  if(isMgr())h+=`<div class="card"><h3>Stock history</h3><p class="mut">Last 100</p><table><tr><th>Date (UTC)</th><th>Product</th><th>Branch</th><th>Type</th><th class="num">Quantity</th><th>Reference</th><th>Note</th></tr>${movements.map(m=>`<tr><td>${esc(m.created_at)}</td><td>${esc(m.name)} <span class="mut">${esc(m.sku)}</span></td><td>${esc(m.branch)}</td><td>${esc(m.kind)}</td><td class="num">${m.qty>0?'+':''}${m.qty}</td><td>${m.ref_id??'—'}</td><td>${esc(m.note||'')}</td></tr>`).join('')||'<tr><td colspan="7" class="mut">No stock movements yet</td></tr>'}</table></div>`;
  V().innerHTML=h;renderStock(inv);
  $('#stock-branch').dataset.previous=String(initialBranch);
  $('#stock-branch').onchange=async()=>{
    const select=$('#stock-branch'),previous=select.dataset.previous;select.disabled=true;
    try{const rows=await api('/branches/'+select.value+'/stock');select.dataset.previous=select.value;renderStock(rows)}
    catch(e){select.value=previous;toast(e.message,1)}
    finally{select.disabled=false}
  };
  if(isMgr()){
    $('#pf').onsubmit=async e=>{e.preventDefault();try{await api('/products',{method:'POST',body:{sku:$('#p1').value,name:$('#p2').value,price_cents:cents($('#p3').value),reorder_level:+$('#p4').value||0,barcode:$('#p5').value||null}});toast('Product added');stockV()}catch(x){toast(x.message,1)}};
    const fillE=()=>{const p=pr.find(x=>x.id===+$('#e1').value);if(!p)return;$('#e2').value=p.name;$('#e3').value=(p.price_cents/100).toFixed(2);$('#e4').value=p.reorder_level;$('#e5').value=p.barcode||'';$('#e6').checked=p.active};
    $('#e1').onchange=fillE;fillE();
    $('#ef').onsubmit=async e=>{e.preventDefault();try{await api('/products/'+$('#e1').value,{method:'PATCH',body:{name:$('#e2').value,price_cents:cents($('#e3').value),reorder_level:+$('#e4').value||0,barcode:$('#e5').value,active:$('#e6').checked}});toast('Product updated');stockV()}catch(x){toast(x.message,1)}};
    $('#af').onsubmit=async e=>{e.preventDefault();try{await api('/inventory/adjust',{method:'POST',body:{product_id:+$('#a1').value,branch_id:+$('#a0').value,qty:+$('#a2').value,note:$('#a3').value||null}});toast('Stock adjusted');stockV()}catch(x){toast(x.message,1)}};
  }
}


/* ---------- Branches ---------- */
async function branchesV(){
  const [branches,transfers]=await Promise.all([api('/branches'),api('/stock-transfers')]);
  const active=branches.filter(b=>b.active);
  const branchOptions=active.map(b=>`<option value="${b.id}">${esc(b.name)} · ${esc(b.code)}</option>`).join('');
  V().innerHTML=`<div class="card"><h3>Branches</h3>
    <table><tr><th>Code</th><th>Branch</th><th>Address</th><th>Status</th></tr>${branches.map(b=>`<tr><td>${esc(b.code)}</td><td>${esc(b.name)}</td><td>${esc(b.address||'—')}</td><td>${b.active?'Active':'Inactive'}</td></tr>`).join('')}</table>
    <form id="bf" class="cols"><label>Branch code<input id="bc" maxlength="24" required placeholder="e.g. KISUMU"></label>
    <label>Branch name<input id="bn" maxlength="100" required placeholder="e.g. Kisumu Branch"></label>
    <label>Address<input id="ba"></label><button class="pri">Add branch</button></form></div>
    <div class="card"><h3>Branch stock</h3><label>Select branch<select id="bs">${branchOptions}</select></label><div id="branch-stock"></div></div>
    <div class="card"><h3>Transfer stock</h3>
    <form id="btf" class="cols"><label>From branch<select id="btfrom">${branchOptions}</select></label>
    <label>To branch<select id="btto">${branchOptions}</select></label>
    <label>Product<select id="btp"></select></label><label>Quantity<input id="btq" type="number" min="1" step="1" required></label>
    <label>Note (optional)<input id="btn"></label><button class="pri">Transfer</button></form></div>
    <div class="card"><h3>Recent transfers</h3><table><tr><th>Transfer</th><th>Product</th><th>Qty</th><th>From</th><th>To</th><th>Date (UTC)</th><th>Note</th></tr>
    ${transfers.map(t=>`<tr><td>#${t.id}</td><td>${esc(t.product)} <span class="mut">${esc(t.sku)}</span></td><td>${t.qty}</td><td>${esc(t.from_branch)}</td><td>${esc(t.to_branch)}</td><td>${esc(t.created_at)}</td><td>${esc(t.note||'—')}</td></tr>`).join('')||'<tr><td colspan="7" class="mut">No transfers yet</td></tr>'}</table></div>`;
  const loadStock=async()=>{try{const rows=await api('/branches/'+$('#bs').value+'/stock');
    $('#branch-stock').innerHTML=`<table><tr><th>SKU</th><th>Product</th><th class="num">On hand</th><th class="num">Reorder at</th></tr>`+
      rows.map(x=>`<tr class="${x.on_hand<=x.reorder_level?'low':''}"><td>${esc(x.sku)}</td><td>${esc(x.name)}</td><td class="num">${x.on_hand}</td><td class="num">${x.reorder_level}</td></tr>`).join('')+'</table>';}catch(e){toast(e.message,1)}};
  $('#bs').onchange=loadStock;await loadStock();
  const products=await api('/products');
  $('#btp').innerHTML=products.filter(p=>p.active).map(p=>`<option value="${p.id}">${esc(p.name)} · ${esc(p.sku)}</option>`).join('');
  $('#bf').onsubmit=async e=>{e.preventDefault();try{await api('/branches',{method:'POST',body:{code:$('#bc').value,name:$('#bn').value,address:$('#ba').value||null}});toast('Branch created');branchesV()}catch(x){toast(x.message,1)}};
  $('#btf').onsubmit=async e=>{e.preventDefault();if($('#btfrom').value===$('#btto').value)return toast('Choose two different branches',1);
    try{await api('/stock-transfers',{method:'POST',body:{from_branch_id:+$('#btfrom').value,to_branch_id:+$('#btto').value,product_id:+$('#btp').value,qty:+$('#btq').value,note:$('#btn').value||null}});
      toast('Stock moved');branchesV()}catch(x){toast(x.message,1)}};
}

/* ---------- Dashboard ---------- */
async function dash(){
  const s=await api('/reports/summary');
  branchList=(s.branches||[]).filter(b=>b.active);
  const selected=String(s.selected_branch_id||'');
  const st=(l,v)=>`<div class="stat"><span>${l}</span><b>${v}</b></div>`;
  const lowStock=rows=>rows.map(i=>`<div class="row"><span>${esc(i.name)}</span><b>${i.on_hand}</b></div>`).join('')||'<p class="mut">Nothing low</p>';
  V().innerHTML=`<div class="stats">${st('Sales today',s.sales_today)}${st('Net revenue today',money(s.net_revenue_today_cents))}${st('Net revenue total',money(s.net_revenue_total_cents))}
   ${st('Refunds total',money(s.refunds_total_cents))}${st('Inventory value',money(s.inventory_value_cents))}${st('Low-stock items · all branches',s.low_stock_items)}${st('Open POs',s.open_purchase_orders)}</div>
   <div class="cols"><div class="card"><h3>Top products · all branches</h3>${s.top_products.map(t=>`<div class="row"><span>${esc(t.name)}</span><span class="mut">${t.units} sold</span><b>${money(t.revenue_cents)}</b></div>`).join('')||'<p class="mut">No sales yet</p>'}</div>
   <div class="card"><h3>Low stock by branch</h3><label>Branch<select id="dash-branch">${branchList.map(b=>`<option value="${b.id}" ${String(b.id)===selected?'selected':''}>${esc(b.name)}</option>`).join('')}</select></label><div id="dash-low-stock">${lowStock(s.low_stock||[])}</div></div></div>`;
  const loadLow=async()=>{try{const rows=await api('/inventory/low-stock?branch_id='+$('#dash-branch').value);$('#dash-low-stock').innerHTML=lowStock(rows)}catch(e){toast(e.message,1)}};
  $('#dash-branch').onchange=loadLow;
}

/* ---------- Purchasing ---------- */
async function buy(){
  V().innerHTML=`<div class="card"><div class="qk" aria-label="Purchasing sections">
    <button class="sm" type="button" data-purchase-section="orders">Purchase orders</button>
    <button class="sm" type="button" data-purchase-section="invoices">Customer invoices</button>
    <button class="sm" type="button" data-purchase-section="bills">Supplier bills</button>
  </div></div><div id="purchase-content"></div>`;
  const select=section=>{
    document.querySelectorAll('[data-purchase-section]').forEach(b=>b.classList.toggle('on',b.dataset.purchaseSection===section));
    if(section==='invoices')invoicesV();
    else if(section==='bills')supplierBillsV();
    else buyOrders();
  };
  document.querySelectorAll('[data-purchase-section]').forEach(b=>b.onclick=()=>select(b.dataset.purchaseSection));
  select('orders');
}
function purchaseContent(){return $('#purchase-content')||V();}
async function buyOrders(){
  const [sup,p,pos_,branches]=await Promise.all([api('/suppliers'),api('/products'),api('/purchase-orders'),api('/branches')]);
  branchList=branches.filter(b=>b.active);
  setProducts(p);const S=Object.fromEntries(sup.map(s=>[s.id,s.name]));
  $('#purchase-content').innerHTML=`<div class="cols"><form class="card" id="sf"><h3>New supplier</h3><label>Name<input id="s1" required></label><label>Email<input id="s2" type="email"></label><button class="pri">Add supplier</button></form>
  <div class="card"><h3>New purchase order</h3><label>Supplier<select id="o1">${sup.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
  <label>Product<select id="o2">${p.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
  <label>Quantity<input id="o3" type="number" min="1" value="1"></label><label>Unit cost<input id="o4" type="number" min="0" step="0.01" value="0"></label>
  <button class="sm" id="oadd" type="button">Add line</button><div id="olines"></div><button class="pri" id="osave">Create order</button></div></div>
  <div class="card"><h3>Purchase orders</h3><label>Receive into branch<select id="receive-branch">${branchList.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label><table><tr><th>#</th><th>Supplier</th><th>Status</th><th></th></tr>${pos_.map(o=>`<tr><td>${o.id}</td><td>${esc(S[o.supplier_id]||o.supplier_id)}</td><td>${esc(o.status)}</td><td><button class="sm" data-po-view="${o.id}">View</button> ${o.status==='open'||o.status==='partially_received'?`<button class="sm" data-r="${o.id}">Receive</button>`:''}</td></tr>`).join('')}</table><div id="po-detail"></div></div>`;
  drawPo();
  $('#sf').onsubmit=async e=>{e.preventDefault();try{await api('/suppliers',{method:'POST',body:{name:$('#s1').value,email:$('#s2').value||null}});toast('Supplier added');buy()}catch(x){toast(x.message,1)}};
  $('#oadd').onclick=()=>{
    const productId=+$('#o2').value,qty=Number($('#o3').value),unitCost=cents($('#o4').value);
    if(!productId||!prods.some(p=>p.id===productId))return toast('Choose a product',1);
    if(!Number.isSafeInteger(qty)||qty<1)return toast('Enter a whole quantity',1);
    if(!Number.isSafeInteger(unitCost)||unitCost<0)return toast('Invalid cost',1);
    poLines.push({product_id:productId,qty,unit_cost_cents:unitCost});drawPo();
  };
  $('#osave').onclick=async()=>{
    if(!+$('#o1').value)return toast('Add a supplier first',1);
    if(!poLines.length)return toast('Add a product',1);
    const button=$('#osave');button.disabled=true;button.textContent='Saving…';
    try{await api('/purchase-orders',{method:'POST',body:{supplier_id:+$('#o1').value,lines:poLines}});poLines=[];toast('Order created');buy()}
    catch(x){toast(x.message,1);button.disabled=false;button.textContent='Create order'}
  };
  document.querySelectorAll('[data-po-view]').forEach(b=>b.onclick=async()=>{
    const id=+b.dataset.poView, panel=$('#po-detail'); b.disabled=true;
    try{
      const order=await api('/purchase-orders/'+id);
      const names=Object.fromEntries(prods.map(p=>[p.id,p.name]));
      panel.innerHTML='<div class="card"><h3>Purchase order #'+order.id+'</h3><p class="mut">Supplier: '+esc(S[order.supplier_id]||order.supplier_id)+' · Status: '+esc(order.status)+'</p>'+
        '<table><tr><th>Product</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Outstanding</th><th class="num">Unit cost</th></tr>'+
        order.lines.map(line=>'<tr><td>'+esc(names[line.product_id]||('Product '+line.product_id))+'</td><td class="num">'+line.qty+'</td><td class="num">'+line.received_qty+'</td><td class="num">'+(line.qty-line.received_qty)+'</td><td class="num">'+money(line.unit_cost_cents)+'</td></tr>').join('')+'</table>'+
        '<div class="total"><span>Order total</span><b>'+money(order.total_cents)+'</b></div></div>';
      panel.scrollIntoView({behavior:'smooth',block:'nearest'});
    }catch(x){toast(x.message,1)}finally{b.disabled=false}
  });
  document.querySelectorAll('[data-r]').forEach(b=>b.onclick=async()=>{
    const panel=$('#po-detail');b.disabled=true;
    try{
      const order=await api('/purchase-orders/'+b.dataset.r);
      const names=Object.fromEntries(prods.map(p=>[p.id,p.name]));
      panel.innerHTML='<div class="card"><h3>Receive purchase order #'+order.id+'</h3><p class="mut">Enter quantities received</p>'+
        '<form id="po-receive-form"><table><tr><th>Product</th><th class="num">Outstanding</th><th class="num">Receive now</th></tr>'+
        order.lines.filter(line=>line.qty>line.received_qty).map(line=>'<tr><td>'+esc(names[line.product_id]||('Product '+line.product_id))+'</td><td class="num">'+(line.qty-line.received_qty)+'</td><td><input type="number" min="0" max="'+(line.qty-line.received_qty)+'" step="1" value="0" data-receive-line="'+line.id+'" style="width:90px"></td></tr>').join('')+
        '</table><button class="pri">Receive</button></form></div>';
      $('#po-receive-form').onsubmit=async e=>{
        e.preventDefault();
        const lines=[...document.querySelectorAll('[data-receive-line]')].map(input=>({line_id:+input.dataset.receiveLine,qty:Number(input.value)})).filter(line=>line.qty>0);
        if(!lines.length)return toast('Enter a quantity',1);
        const submit=e.submitter;submit.disabled=true;submit.textContent='Saving…';
        try{
          await api('/purchase-orders/'+order.id+'/receive',{method:'POST',body:{branch_id:+$('#receive-branch').value,lines}});
          toast('Stock received');buy();
        }catch(x){toast(x.message,1);submit.disabled=false;submit.textContent='Receive'}
      };
      panel.scrollIntoView({behavior:'smooth',block:'nearest'});
    }catch(x){toast(x.message,1)}finally{b.disabled=false}
  });
}
function drawPo(){
  const P=Object.fromEntries(prods.map(p=>[p.id,p.name]));
  const total=poLines.reduce((sum,line)=>sum+line.qty*line.unit_cost_cents,0);
  $('#olines').innerHTML=poLines.map((l,i)=>`<div class="row"><span><b>${esc(P[l.product_id]||('Product '+l.product_id))}</b><small class="mut"> · ${l.qty} × ${money(l.unit_cost_cents)} each</small></span><span>${money(l.qty*l.unit_cost_cents)} <button class="sm" type="button" data-po-remove="${i}" aria-label="Remove ${esc(P[l.product_id]||'product')}">Remove</button></span></div>`).join('')+
    (poLines.length?`<div class="total"><span>Order estimate</span><b>${money(total)}</b></div>`:'<p class="mut">No products added yet.</p>');
  document.querySelectorAll('[data-po-remove]').forEach(b=>b.onclick=()=>{poLines.splice(+b.dataset.poRemove,1);drawPo()});
}

/* ---------- Returns ---------- */
async function ret(){
  const sales=await api('/sales');
  V().innerHTML=`<div class="card"><h3>Recent sales</h3><table><tr><th>#</th><th>Date</th><th class="num">Total</th><th></th></tr>${sales.map(s=>`<tr><td>${s.id}</td><td>${esc(s.created_at)}</td><td class="num">${money(s.total_cents)}</td><td><button class="sm" data-s="${s.id}">Return items</button></td></tr>`).join('')}</table></div><div id="rf"></div>`;
  document.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>retForm(+b.dataset.s));
}
async function retForm(id){
  const [s,p]=await Promise.all([api('/sales/'+id),api('/products')]);const P=Object.fromEntries(p.map(x=>[x.id,x.name]));
  $('#rf').innerHTML=`<form class="card" id="rform"><h3>Return from sale #${id}</h3>`+
   s.lines.map(l=>`<label>${esc(P[l.product_id]||l.product_id)} (sold ${l.qty})<input type="number" min="0" max="${l.qty}" value="0" data-p="${l.product_id}"></label>`).join('')+
   `<label>Reason<input id="rr"></label><button class="pri">Refund</button></form>`;
  $('#rform').onsubmit=async e=>{e.preventDefault();
    const lines=[...document.querySelectorAll('[data-p]')].map(i=>({product_id:+i.dataset.p,qty:+i.value})).filter(l=>l.qty>0);
    if(!lines.length)return toast('Enter a quantity to return',1);
    try{const r=await api('/sales/'+id+'/returns',{method:'POST',body:{reason:$('#rr').value||null,lines}});toast('Refund '+money(r.refund_cents)+(r.paid_back_cents?' - give back '+money(r.paid_back_cents)+' by '+r.paid_back_method:''));$('#rf').innerHTML=''}catch(x){toast(x.message,1)}};
}

/* ---------- Till (cash drawer) ---------- */
let lastZ=null;
const varText=v=>v===0?'Balanced':v>0?'Over by '+money(v):'Short by '+money(-v);
const varCls=v=>v===0?'bal':v>0?'over':'short';
function sessRows(rows,showUser){
  return `<table><tr><th>#</th>${showUser?'<th>Cashier</th>':''}<th>Opened</th><th>Closed</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Variance</th>${showUser?'<th></th>':''}</tr>`+
   (rows.map(s=>`<tr><td>${s.id}</td>${showUser?`<td>${esc(s.username)}</td>`:''}<td>${esc(s.opened_at)}</td><td>${s.closed_at?esc(s.closed_at):'<span class="mut">open</span>'}</td>
    <td class="num">${s.expected_cash_cents==null?'':money(s.expected_cash_cents)}</td><td class="num">${s.counted_cash_cents==null?'':money(s.counted_cash_cents)}</td>
    <td class="num ${s.variance_cents==null?'':varCls(s.variance_cents)}">${s.variance_cents==null?'':varText(s.variance_cents)}</td>${showUser?`<td><button class="sm" data-sd="${s.id}">Details</button>${!s.closed_at&&s.username!==user?` <button class="sm" data-fc="${s.id}">Force close</button>`:''}</td>`:''}</tr>`).join('')||`<tr><td class="mut" colspan="9">No sessions yet</td></tr>`)+'</table>';
}
function zLines(t,s){
  const ln=(l,v)=>`<div class="row"><span>${l}</span><span>${v}</span></div>`;
  return ln('Opening float',money(s.opening_float_cents))+ln('Cash sales',money(t.cash_sales_cents))+ln('Cash refunds','−'+money(t.cash_refunds_cents))+
    ln('Paid in',money(t.paid_in_cents))+ln('Paid out','−'+money(t.paid_out_cents))+ln('<b>Expected in drawer</b>','<b>'+money(t.expected_cash_cents)+'</b>')+
    ln('Card sales (not in drawer)',money(t.card_sales_cents))+ln('Mobile sales (not in drawer)',money(t.mobile_sales_cents))+ln('Credit sales (not in drawer)',money(t.credit_sales_cents));
}
async function till(){
  const [cur,mine]=await Promise.all([api('/till/current'),api('/till/mine')]);
  const all=isMgr()?await api('/till/sessions'):[];
  let h='';
  if(lastZ){const z=lastZ;lastZ=null;
    h+=`<div class="card"><h3>Till closed</h3>${zLines(z.totals,z.session)}<div class="row"><span>Counted</span><b>${money(z.session.counted_cash_cents)}</b></div>
    <div class="total"><span>Result</span><b class="${varCls(z.session.variance_cents)}">${varText(z.session.variance_cents)}</b></div></div>`}
  if(!cur.open){
    h+=`<form class="card" id="tof" style="max-width:380px"><h3>Open till</h3><label>Opening cash<input id="t1" type="number" step="0.01" min="0" value="0" required></label><button class="pri">Open till</button></form>`;
  }else{
    const t=cur.totals,s=cur.session,st=(l,v)=>`<div class="stat"><span>${l}</span><b>${v}</b></div>`;
    h+=`<div class="stats">${st('Opened (UTC)',esc(s.opened_at.slice(11,16)))}${st('Sales on this till',t.sales_count)}${st('Cash sales',money(t.cash_sales_cents))}${st('Expected in drawer',money(t.expected_cash_cents))}</div>
    <div class="cols"><div class="card"><h3>This till</h3>${zLines(t,s)}</div>
    <form class="card" id="tmf"><h3>Cash in / out</h3><label>Direction<select id="m1"><option value="out">Paid out (e.g. petty cash)</option><option value="in">Paid in</option></select></label>
     <label>Amount<input id="m2" type="number" step="0.01" min="0.01" required></label><label>Reason<input id="m3" required></label><button class="pri">Record</button></form>
    <form class="card" id="tcf"><h3>Close till</h3><label>Counted cash<input id="c1t" type="number" step="0.01" min="0" required></label>
     <label>Note (optional)<input id="c2t"></label><button class="pri">Close till</button></form></div>`;
  }
  h+=`<div class="card"><h3>My recent sessions</h3>${sessRows(mine,false)}</div>`;
  if(isMgr())h+=`<div class="card"><h3>All sessions</h3>${sessRows(all,true)}<div id="sdet"></div></div>`;
  V().innerHTML=h;
  if(!cur.open)$('#tof').onsubmit=async e=>{e.preventDefault();try{await api('/till/open',{method:'POST',body:{opening_float_cents:cents($('#t1').value)}});toast('Till opened');till()}catch(x){toast(x.message,1)}};
  else{
    $('#tmf').onsubmit=async e=>{e.preventDefault();try{await api('/till/movements',{method:'POST',body:{direction:$('#m1').value,amount_cents:cents($('#m2').value),reason:$('#m3').value}});toast('Recorded');till()}catch(x){toast(x.message,1)}};
    $('#tcf').onsubmit=async e=>{e.preventDefault();try{lastZ=await api('/till/close',{method:'POST',body:{counted_cash_cents:cents($('#c1t').value),note:$('#c2t').value||null}});till()}catch(x){toast(x.message,1)}};
  }
  document.querySelectorAll('[data-fc]').forEach(b=>b.onclick=()=>{
    $('#sdet').innerHTML=`<form id="fcf"><h3>Force-close session #${+b.dataset.fc}</h3>
     <label>Counted cash<input id="fc1" type="number" step="0.01" min="0" required></label><label>Reason<input id="fc2" required></label><button class="pri">Force close</button></form>`;
    $('#fcf').onsubmit=async e=>{e.preventDefault();try{lastZ=await api('/till/sessions/'+b.dataset.fc+'/force-close',{method:'POST',body:{counted_cash_cents:cents($('#fc1').value),reason:$('#fc2').value}});till()}catch(x){toast(x.message,1)}}});
  document.querySelectorAll('[data-sd]').forEach(b=>b.onclick=async()=>{try{const d=await api('/till/sessions/'+b.dataset.sd);
    $('#sdet').innerHTML=`<h3>Session #${d.session.id} · ${esc(d.username)}</h3>${d.closed_by?`<p class="mut">Closed by ${esc(d.closed_by)}</p>`:''}${zLines(d.totals,d.session)}`+
      (d.movements.map(m=>`<div class="row"><span>${m.amount_cents>0?'Paid in':'Paid out'}: ${esc(m.reason)} <span class="mut">(${esc(m.by)}, ${esc(m.at)})</span></span><b>${money(Math.abs(m.amount_cents))}</b></div>`).join('')||'<p class="mut">No cash in/out</p>')+
      (d.session.note?`<p>Note: ${esc(d.session.note)}</p>`:'')}catch(x){toast(x.message,1)}});
}

/* ---------- Transactions ---------- */
async function transactions(){
  const [sales,products]=await Promise.all([
    api('/transactions'),api('/products')
  ]);
  const names=Object.fromEntries(products.map(p=>[p.id,p.name]));
  V().innerHTML=`<div class="card">
    <div class="cols"><label>Search transaction<input id="txq" placeholder="Sale # or payment"></label>
    <label>Payment method<select id="txpay"><option value="">All methods</option><option value="cash">Cash</option><option value="card">Card</option><option value="mobile">Mobile</option></select></label></div>
    <p class="mut">Last 100</p>
    <div id="txrows"></div><div id="txdetail"></div></div>`;
  const draw=()=>{
    const q=$('#txq').value.trim().toLowerCase(),method=$('#txpay').value;
    const rows=sales.filter(s=>(!method||s.payment_method===method)&&(!q||String(s.id).includes(q)||s.payment_method.includes(q)));
    $('#txrows').innerHTML=`<table><tr><th>Receipt</th><th>Date (UTC)</th><th>Payment</th><th>Subtotal</th><th>Discount</th><th>Total</th><th></th></tr>`+
      rows.map(s=>`<tr><td>#${s.id}</td><td>${esc(s.created_at)}</td><td>${esc(s.payment_method)}</td><td>${money(s.subtotal_cents)}</td><td>${money(s.discount_cents)}</td><td><b>${money(s.total_cents)}</b></td><td><button class="sm" data-tx="${s.id}">View receipt</button></td></tr>`).join('')+
      `</table><p class="mut">${rows.length} transaction(s)</p>`+(rows.length?'':'<p class="mut">No matches</p>');
    document.querySelectorAll('[data-tx]').forEach(b=>b.onclick=async()=>{
      try{
        const r=await api('/sales/'+b.dataset.tx);
        $('#txdetail').innerHTML=`<div class="rcpt"><h3>TradeCore · Receipt #${r.id}</h3>
          <p class="mut">${esc(r.created_at)} · ${esc(r.payment_method)}</p>
          ${r.lines.map(l=>`<div class="row"><span>${esc(names[l.product_id]||('Product '+l.product_id))} × ${l.qty}</span><b>${money(l.unit_price_cents*l.qty)}</b></div>`).join('')}
          <div class="row"><span>Subtotal</span><b>${money(r.subtotal_cents)}</b></div>
          <div class="row"><span>Discount</span><b>−${money(r.discount_cents)}</b></div>
          <div class="total"><span>Total paid</span><b>${money(r.total_cents)}</b></div>
          <button class="sm noprint" id="txprint">Print receipt</button></div>`;
        $('#txprint').onclick=()=>window.print();
      }catch(e){toast(e.message,1)}
    });
  };
  $('#txq').oninput=draw;$('#txpay').onchange=draw;draw();
}

/* ---------- Reports ---------- */
const isoDay=d=>d.toISOString().slice(0,10);   // UTC days, same as the server
async function download(path,name){
  const r=await fetch(path,{headers:{Authorization:'Bearer '+token}});
  if(!r.ok){const j=await r.json().catch(()=>({}));throw new Error(j.error||r.statusText)}
  const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function expensesV(){
  const data=await Promise.all([api('/expenses/summary'),api('/expenses')]),summary=data[0],rows=data[1];
  V().innerHTML='<div class="stats"><div class="stat"><span>Expenses today</span><b>'+money(summary.expenses_today_cents)+'</b></div><div class="stat"><span>Total expenses</span><b>'+money(summary.expenses_total_cents)+'</b></div><div class="stat"><span>Records</span><b>'+summary.expense_count+'</b></div></div>'+
    '<div class="cols"><form class="card" id="expense-form"><h3>Record an expense</h3><label>Category<input id="expense-category" maxlength="80" required></label><label>Description<input id="expense-description" maxlength="500" required></label><label>Amount<input id="expense-amount" type="number" min="0.01" step="0.01" required></label><label>Paid using<select id="expense-method"><option value="cash">Cash</option><option value="mobile">Mobile money</option><option value="card">Card</option><option value="bank">Bank</option></select></label><p class="mut">Cash needs an open till</p><label>Reference<input id="expense-reference" maxlength="120"></label><button class="pri">Save expense</button></form>'+
    '<div class="card"><h3>Recent expenses</h3><table><tr><th>Date</th><th>Category</th><th>Description</th><th>Method</th><th class="num">Amount</th></tr>'+
    (rows.map(x=>'<tr><td>'+esc(x.created_at)+'</td><td>'+esc(x.category)+'</td><td>'+esc(x.description)+'</td><td>'+esc(x.payment_method)+'</td><td class="num">'+money(x.amount_cents)+'</td></tr>').join('')||'<tr><td colspan="5" class="mut">No expenses recorded yet.</td></tr>')+'</table></div></div>';
  $('#expense-form').onsubmit=async e=>{e.preventDefault();const amount=cents($('#expense-amount').value);if(!Number.isSafeInteger(amount)||amount<=0)return toast('Invalid amount',1);const b=e.submitter;b.disabled=true;
    try{await api('/expenses',{method:'POST',body:{category:$('#expense-category').value,description:$('#expense-description').value,amount_cents:amount,payment_method:$('#expense-method').value,reference:$('#expense-reference').value||null}});toast('Expense recorded');expensesV()}catch(x){toast(x.message,1);b.disabled=false}};
}
async function invoicesV(){
  const data=await Promise.all([api('/invoices'),api('/sales'),api('/customers')]),rows=data[0],sales=data[1],customers=data[2];
  const billed=new Set(rows.map(x=>x.sale_id)),names=Object.fromEntries(customers.map(x=>[x.id,x.name]));
  const eligible=sales.filter(x=>x.payment_method==='credit'&&x.customer_id&&!billed.has(x.id)),today=new Date().toISOString().slice(0,10);
  purchaseContent().innerHTML='<div class="cols"><form class="card" id="invoice-form"><h3>Create customer invoice</h3><label>Unbilled credit sale<select id="invoice-sale" '+(eligible.length?'':'disabled')+'>'+
    (eligible.map(x=>'<option value="'+x.id+'">Sale #'+x.id+' · '+esc(names[x.customer_id]||('Customer '+x.customer_id))+' · '+money(x.total_cents)+'</option>').join('')||'<option value="">No unbilled credit sales</option>')+
    '</select></label><label>Due date<input id="invoice-due" type="date" value="'+today+'" required></label><button class="pri" '+(eligible.length?'':'disabled')+'>Create invoice</button></form>'+
    '<div class="card"><h3>Customer invoices ('+rows.length+')</h3><table><tr><th>#</th><th>Customer</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th><th></th></tr>'+
    (rows.map(x=>'<tr><td>'+x.id+'</td><td>'+esc(x.customer_name)+'</td><td>'+esc(x.due_date)+'</td><td>'+esc(x.status)+'</td><td class="num">'+money(x.total_cents)+'</td><td class="num">'+money(x.balance_cents)+'</td><td><button class="sm" data-invoice="'+x.id+'">View / pay</button></td></tr>').join('')||'<tr><td colspan="7" class="mut">No invoices yet.</td></tr>')+'</table></div></div><div id="invoice-detail"></div>';
  $('#invoice-form').onsubmit=async e=>{e.preventDefault();if(!$('#invoice-sale').value)return;const b=e.submitter;b.disabled=true;try{await api('/invoices',{method:'POST',body:{sale_id:+$('#invoice-sale').value,due_date:$('#invoice-due').value}});toast('Invoice created');invoicesV()}catch(x){toast(x.message,1);b.disabled=false}};
  document.querySelectorAll('[data-invoice]').forEach(b=>b.onclick=()=>invoiceDetail(+b.dataset.invoice));
}
async function invoiceDetail(id){
  const d=await api('/invoices/'+id),x=d.invoice;
  $('#invoice-detail').innerHTML='<div class="card"><h3>Invoice #'+x.id+' · '+esc(x.customer_name)+'</h3><div class="stats"><div class="stat"><span>Total</span><b>'+money(x.total_cents)+'</b></div><div class="stat"><span>Paid</span><b>'+money(x.paid_cents)+'</b></div><div class="stat"><span>Balance</span><b>'+money(x.balance_cents)+'</b></div><div class="stat"><span>Status</span><b>'+esc(x.status)+'</b></div></div><h4>Payments</h4><table><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr>'+
    (d.payments.map(p=>'<tr><td>'+esc(p.received_at)+'</td><td>'+esc(p.payment_method)+'</td><td>'+esc(p.reference||'')+'</td><td class="num">'+money(p.amount_cents)+'</td></tr>').join('')||'<tr><td colspan="4" class="mut">No payments recorded.</td></tr>')+'</table>'+
    (x.balance_cents>0?'<form id="invoice-payment" class="cols"><label>Payment amount<input id="invoice-pay-amount" type="number" min="0.01" step="0.01" required></label><label>Method<select id="invoice-pay-method"><option value="cash">Cash</option><option value="mobile">Mobile money</option><option value="card">Card</option><option value="bank">Bank</option></select></label><label>Reference<input id="invoice-pay-reference"></label><button class="pri">Record payment</button></form>':'')+'</div>';
  if($('#invoice-payment'))$('#invoice-payment').onsubmit=async e=>{e.preventDefault();const amount=cents($('#invoice-pay-amount').value);if(!Number.isSafeInteger(amount)||amount<=0)return toast('Invalid amount',1);const b=e.submitter;b.disabled=true;try{await api('/invoices/'+id+'/payments',{method:'POST',body:{amount_cents:amount,payment_method:$('#invoice-pay-method').value,reference:$('#invoice-pay-reference').value||null}});toast('Payment recorded');await invoicesV();await invoiceDetail(id)}catch(x){toast(x.message,1);b.disabled=false}};
}
async function supplierBillsV(){
  const data=await Promise.all([api('/supplier-bills'),api('/purchase-orders'),api('/suppliers')]),rows=data[0],orders=data[1],suppliers=data[2];
  const billed=new Set(rows.map(x=>x.purchase_order_id)),names=Object.fromEntries(suppliers.map(x=>[x.id,x.name]));
  const eligible=orders.filter(x=>x.status==='received'&&!billed.has(x.id)),today=new Date().toISOString().slice(0,10);
  purchaseContent().innerHTML='<div class="cols"><form class="card" id="bill-form"><h3>Create supplier bill</h3><label>Received purchase order<select id="bill-order" '+(eligible.length?'':'disabled')+'>'+
    (eligible.map(x=>'<option value="'+x.id+'">PO #'+x.id+' · '+esc(names[x.supplier_id]||('Supplier '+x.supplier_id))+'</option>').join('')||'<option value="">No unbilled received orders</option>')+
    '</select></label><label>Due date<input id="bill-due" type="date" value="'+today+'" required></label><button class="pri" '+(eligible.length?'':'disabled')+'>Create supplier bill</button></form>'+
    '<div class="card"><h3>Supplier bills ('+rows.length+')</h3><table><tr><th>#</th><th>Supplier</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th><th></th></tr>'+
    (rows.map(x=>'<tr><td>'+x.id+'</td><td>'+esc(x.supplier_name)+'</td><td>'+esc(x.due_date)+'</td><td>'+esc(x.status)+'</td><td class="num">'+money(x.total_cents)+'</td><td class="num">'+money(x.balance_cents)+'</td><td><button class="sm" data-bill="'+x.id+'">View / pay</button></td></tr>').join('')||'<tr><td colspan="7" class="mut">No supplier bills yet.</td></tr>')+'</table></div></div><div id="bill-detail"></div>';
  $('#bill-form').onsubmit=async e=>{e.preventDefault();if(!$('#bill-order').value)return;const b=e.submitter;b.disabled=true;try{await api('/supplier-bills',{method:'POST',body:{purchase_order_id:+$('#bill-order').value,due_date:$('#bill-due').value}});toast('Supplier bill created');supplierBillsV()}catch(x){toast(x.message,1);b.disabled=false}};
  document.querySelectorAll('[data-bill]').forEach(b=>b.onclick=()=>supplierBillDetail(+b.dataset.bill));
}
async function supplierBillDetail(id){
  const d=await api('/supplier-bills/'+id),x=d.bill;
  $('#bill-detail').innerHTML='<div class="card"><h3>Supplier bill #'+x.id+' · '+esc(x.supplier_name)+'</h3><div class="stats"><div class="stat"><span>Total</span><b>'+money(x.total_cents)+'</b></div><div class="stat"><span>Paid</span><b>'+money(x.paid_cents)+'</b></div><div class="stat"><span>Balance</span><b>'+money(x.balance_cents)+'</b></div><div class="stat"><span>Status</span><b>'+esc(x.status)+'</b></div></div><h4>Payments</h4><table><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr>'+
    (d.payments.map(p=>'<tr><td>'+esc(p.paid_at)+'</td><td>'+esc(p.payment_method)+'</td><td>'+esc(p.reference||'')+'</td><td class="num">'+money(p.amount_cents)+'</td></tr>').join('')||'<tr><td colspan="4" class="mut">No payments recorded.</td></tr>')+'</table>'+
    (x.balance_cents>0?'<form id="bill-payment" class="cols"><label>Payment amount<input id="bill-pay-amount" type="number" min="0.01" step="0.01" required></label><label>Method<select id="bill-pay-method"><option value="cash">Cash</option><option value="mobile">Mobile money</option><option value="card">Card</option><option value="bank">Bank</option></select></label><label>Reference<input id="bill-pay-reference"></label><button class="pri">Record payment</button></form>':'')+'</div>';
  if($('#bill-payment'))$('#bill-payment').onsubmit=async e=>{e.preventDefault();const amount=cents($('#bill-pay-amount').value);if(!Number.isSafeInteger(amount)||amount<=0)return toast('Invalid amount',1);const b=e.submitter;b.disabled=true;try{await api('/supplier-bills/'+id+'/payments',{method:'POST',body:{amount_cents:amount,payment_method:$('#bill-pay-method').value,reference:$('#bill-pay-reference').value||null}});toast('Payment recorded');await supplierBillsV();await supplierBillDetail(id)}catch(x){toast(x.message,1);b.disabled=false}};
}

async function mpesaCard(){
  const rows=await api('/mpesa/payments',{quiet:true});
  if(!rows.length||!$('#rep')||$('#mpesa-card'))return;
  const card=document.createElement('div');card.className='card';card.id='mpesa-card';
  card.innerHTML='<h3>M-Pesa prompts</h3><p class="mut">Last 100, Nairobi time. Highlighted rows need checking.</p><table><tr><th>Time</th><th>Phone</th><th class="num">Amount</th><th>Status</th><th>Sale</th><th>M-Pesa code</th></tr>'+
    rows.map(x=>'<tr class="'+(x.status==='pending'||(x.status==='paid'&&!x.sale_id)?'low':'')+'"><td>'+esc(x.created_at)+'</td><td>'+esc(x.phone)+'</td><td class="num">'+money(x.amount_cents)+'</td><td>'+esc(x.status)+
      (x.status==='pending'?' <button class="sm" type="button" data-mp="'+esc(x.id)+'">Check</button>':'')+'</td><td>'+(x.sale_id?'#'+x.sale_id:x.status==='paid'?'<input type="number" min="1" placeholder="Sale no." aria-label="Sale number" style="width:100px"> <button class="sm" type="button" data-match="'+esc(x.id)+'">Match</button>':'none')+'</td><td>'+esc(x.receipt||'')+'</td></tr>').join('')+'</table>';
  V().append(card);
  card.querySelectorAll('[data-match]').forEach(b=>b.onclick=async()=>{
    const sale=+b.previousElementSibling.value;if(!sale)return toast('Enter the sale number',1);
    try{await api('/mpesa/link/'+encodeURIComponent(b.dataset.match),{method:'POST',body:{sale_id:sale}});toast('Payment matched');card.remove();await mpesaCard()}catch(e){toast(e.message,1)}
  });
  card.querySelectorAll('[data-mp]').forEach(b=>b.onclick=async()=>{
    try{await api('/mpesa/status/'+encodeURIComponent(b.dataset.mp));card.remove();await mpesaCard()}catch(e){toast(e.message,1)}
  });
}
async function reportsV(){
  branchList=(await api('/branches')).filter(b=>b.active);
  V().innerHTML=`<div class="card"><div class="qk"><button class="sm" id="ledger-toggle" type="button">Open accounting</button></div><div class="cols"><label>Branch<select id="report-branch"><option value="">All branches</option>${branchList.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label><label>From<input type="date" id="rf"></label><label>To<input type="date" id="rt"></label></div>
   <div class="qk"><button class="sm" data-k="0">Today</button><button class="sm" data-k="6">Last 7 days</button><button class="sm" data-k="29">Last 30 days</button><button class="sm" data-k="m">This month</button>
   <button class="sm" id="dls">Download sales CSV</button><button class="sm" id="dli">Download inventory CSV</button></div></div><div id="rep"></div><div id="ledger-panel" hidden></div>`;
  mpesaCard().catch(e=>toast(e.message,1));
  $('#ledger-toggle').onclick=()=>{const panel=$('#ledger-panel');panel.hidden=!panel.hidden;if(!panel.hidden){panel.scrollIntoView({behavior:'smooth',block:'start'});loadLedger()}};
  const load=async()=>{
    try{
      const branch=$('#report-branch').value;const r=await api('/reports/range?from='+encodeURIComponent($('#rf').value)+'&to='+encodeURIComponent($('#rt').value)+(branch?'&branch_id='+branch:''));
      $('#rf').value=r.from;$('#rt').value=r.to;draw(r)}catch(e){toast(e.message,1)}};
  const set=(f,t)=>{$('#rf').value=f;$('#rt').value=t;load()};
  document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{const today=isoDay(new Date()),k=b.dataset.k;
    set(k==='m'?today.slice(0,8)+'01':isoDay(new Date(Date.now()-(+k)*864e5)),today)});
  $('#rf').onchange=load;$('#rt').onchange=load;$('#report-branch').onchange=load;
  $('#dls').onclick=()=>download('/reports/export/sales.csv?from='+$('#rf').value+'&to='+$('#rt').value+($('#report-branch').value?'&branch_id='+$('#report-branch').value:''),'sales_'+$('#rf').value+'_'+$('#rt').value+'.csv').catch(e=>toast(e.message,1));
  $('#dli').onclick=()=>download('/reports/export/inventory.csv'+($('#report-branch').value?'?branch_id='+$('#report-branch').value:''),'inventory.csv').catch(e=>toast(e.message,1));
  load();
}
async function loadLedger(){
  const panel=$('#ledger-panel');if(!panel)return;
  panel.innerHTML='<div class="card"><p class="mut">Loading…</p></div>';
  try{
    const [accounts,journals,trial]=await Promise.all([api('/accounts'),api('/journal-entries?limit=100'),api('/reports/trial-balance')]);
    const moneyInput=v=>{const n=Number(v);return Number.isSafeInteger(n)&&n>0?Math.round(n*100):0};
    const cash=v=>money(Number(v)||0);
    const options=accounts.filter(a=>a.active).map(a=>'<option value="'+a.id+'">'+esc(a.code+' · '+a.name)+'</option>').join('');
    const typeLabel=t=>({asset:'Asset',liability:'Liability',equity:'Equity',income:'Income',expense:'Expense'}[t]||t);
    panel.innerHTML=`<div class="card"><h3>General ledger</h3><p class="mut">KSh. Posted entries are final.</p>
      <div class="cols"><div><h3>Chart of accounts</h3><table><tr><th>Code</th><th>Account</th><th>Type</th><th>Balance</th></tr>${trial.map(a=>'<tr><td>'+esc(a.code)+'</td><td>'+esc(a.name)+'</td><td>'+typeLabel(a.account_type)+'</td><td>'+cash(a.balance_cents)+'</td></tr>').join('')}</table></div>
      <form id="ledger-account-form"><h3>Add account</h3><label>Code<input name="code" maxlength="20" required></label><label>Name<input name="name" maxlength="120" required></label><label>Type<select name="account_type"><option value="asset">Asset</option><option value="liability">Liability</option><option value="equity">Equity</option><option value="income">Income</option><option value="expense">Expense</option></select></label><button class="sm pri">Add account</button></form></div>
      <form id="ledger-journal-form" class="card"><h3>Post journal entry</h3><div class="cols"><label>Date<input name="entry_date" type="date" value="${isoDay(new Date())}" required></label><label>Description<input name="description" maxlength="500" required></label><label>Reference<input name="reference" maxlength="120"></label></div>
      <div class="cols"><label>Debit account<select name="debit_account">${options}</select></label><label>Credit account<select name="credit_account">${options}</select></label><label>Amount (KSh)<input name="amount" type="number" min="0.01" step="0.01" required></label></div><button class="pri">Post balanced entry</button></form>
      <h3>Recent journal entries</h3><table><tr><th>Date</th><th>Description</th><th>Reference</th><th>Debits</th><th>Credits</th><th></th></tr>${journals.map(j=>'<tr><td>'+esc(j.entry_date)+'</td><td>'+esc(j.description)+'</td><td>'+esc(j.reference||'—')+'</td><td>'+cash(j.debit_cents)+'</td><td>'+cash(j.credit_cents)+'</td><td><button class="sm" data-ledger-entry="'+j.id+'">View</button></td></tr>').join('')||'<tr><td colspan="6" class="mut">No journal entries yet</td></tr>'}</table><div id="ledger-entry-detail"></div>
      <p class="mut">Trial balance totals: debits ${cash(trial.reduce((s,a)=>s+a.debits_cents,0))} · credits ${cash(trial.reduce((s,a)=>s+a.credits_cents,0))}. </p> 
      <div class="card"><h3>Financial statements</h3>
        <div class="cols"><label>Balance sheet as at<input type="date" id="bs-date" value="${isoDay(new Date())}"></label><button class="sm" id="bs-load" type="button">View balance sheet</button></div>
        <div id="balance-sheet-result"></div>
        <div class="cols"><label>Income statement from<input type="date" id="is-from" value="${isoDay(new Date()).slice(0,8)}01"></label><label>To<input type="date" id="is-to" value="${isoDay(new Date())}"></label><button class="sm" id="is-load" type="button">View income statement</button></div>
        <div id="income-statement-result"></div>
      </div>
</div>`;
    const statementMoney=v=>money(Number(v)||0);
    $('#bs-load').onclick=async()=>{const box=$('#balance-sheet-result');box.innerHTML='<p class="mut">Loading…</p>';try{const r=await api('/reports/balance-sheet?as_of='+encodeURIComponent($('#bs-date').value));const rows=(items)=>'<table><tr><th>Code</th><th>Account</th><th class="num">Balance</th></tr>'+items.map(x=>'<tr><td>'+esc(x.code)+'</td><td>'+esc(x.name)+'</td><td class="num">'+statementMoney(x.balance_cents)+'</td></tr>').join('')+'</table>';const t=r.totals;box.innerHTML='<h4>Balance sheet · '+esc(r.as_of)+'</h4><h4>Assets</h4>'+rows(r.assets)+'<h4>Liabilities</h4>'+rows(r.liabilities)+'<h4>Equity</h4>'+rows(r.equity)+'<p>Current earnings <b>'+statementMoney(t.current_earnings_cents)+'</b></p><div class="stats"><div class="stat"><span>Total assets</span><b>'+statementMoney(t.assets_cents)+'</b></div><div class="stat"><span>Liabilities + equity</span><b>'+statementMoney(t.liabilities_and_equity_cents)+'</b></div><div class="stat"><span>Difference</span><b>'+statementMoney(t.difference_cents)+'</b></div></div>'+(t.difference_cents===0?'<p class="mut">Balanced</p>':'<p class="mut">Warning: balance sheet does not balance.</p>')}catch(e){box.innerHTML='<p class="mut">'+esc(e.message)+'</p>'}};
    $('#is-load').onclick=async()=>{const box=$('#income-statement-result');box.innerHTML='<p class="mut">Loading…</p>';try{const r=await api('/reports/income-statement?from='+encodeURIComponent($('#is-from').value)+'&to='+encodeURIComponent($('#is-to').value));const rows=(items)=>'<table><tr><th>Code</th><th>Account</th><th class="num">Amount</th></tr>'+items.map(x=>'<tr><td>'+esc(x.code)+'</td><td>'+esc(x.name)+'</td><td class="num">'+statementMoney(x.amount_cents)+'</td></tr>').join('')+'</table>';box.innerHTML='<h4>Income statement · '+esc(r.from)+' to '+esc(r.to)+'</h4><h4>Income</h4>'+rows(r.income)+'<h4>Expenses</h4>'+rows(r.expenses)+'<div class="stats"><div class="stat"><span>Revenue</span><b>'+statementMoney(r.totals.revenue_cents)+'</b></div><div class="stat"><span>Expenses</span><b>'+statementMoney(r.totals.expenses_cents)+'</b></div><div class="stat"><span>Net profit / (loss)</span><b>'+statementMoney(r.totals.net_profit_cents)+'</b></div></div>'}catch(e){box.innerHTML='<p class="mut">'+esc(e.message)+'</p>'}};
    $('#bs-load').click();$('#is-load').click();
    $('#ledger-account-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));try{await api('/accounts',{method:'POST',body:data});toast('Account created');await loadLedger()}catch(x){toast(x.message,1)}};
    $('#ledger-journal-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));const amount=moneyInput(data.amount);if(!amount)return toast('Invalid amount',1);if(data.debit_account===data.credit_account)return toast('Choose two accounts',1);const b=form.querySelector('button[type="submit"],button:not([type])');b.disabled=true;try{await api('/journal-entries',{method:'POST',body:{entry_date:data.entry_date,description:data.description,reference:data.reference||null,lines:[{account_id:+data.debit_account,debit_cents:amount,credit_cents:0},{account_id:+data.credit_account,debit_cents:0,credit_cents:amount}]}});toast('Journal entry posted');await loadLedger()}catch(x){toast(x.message,1);b.disabled=false}};
    panel.querySelectorAll('[data-ledger-entry]').forEach(b=>b.onclick=async()=>{try{const r=await api('/journal-entries/'+b.dataset.ledgerEntry);const e=r.entry;$('#ledger-entry-detail').innerHTML='<div class="card"><h3>Journal #'+e.id+' · '+esc(e.description)+'</h3><table><tr><th>Account</th><th>Line description</th><th>Debit</th><th>Credit</th></tr>'+r.lines.map(l=>'<tr><td>'+esc(l.account_code+' · '+l.account_name)+'</td><td>'+esc(l.description||'—')+'</td><td>'+cash(l.debit_cents)+'</td><td>'+cash(l.credit_cents)+'</td></tr>').join('')+'</table></div>'}catch(x){toast(x.message,1)}});
  }catch(e){panel.innerHTML='<div class="card"><h3>Could not load</h3><p class="mut">'+esc(e.message)+'</p><button class="sm" id="ledger-retry">Retry</button></div>';$('#ledger-retry').onclick=loadLedger}
}

function draw(r){
  const t=r.totals,st=(l,v)=>`<div class="stat"><span>${l}</span><b>${v}</b></div>`;
  const max=Math.max(1,...r.daily.map(d=>Math.abs(d.net_cents)));
  const tbl=(head,rows)=>`<table><tr>${head.map(x=>`<th>${x}</th>`).join('')}</tr>${rows||'<tr><td class="mut" colspan="9">No data</td></tr>'}</table>`;
  $('#rep').innerHTML=`<div class="stats">${st('Sales',t.sales)}${st('Net revenue',money(t.net_cents))}${st('Before discounts',money(t.gross_cents))}${st('Discounts',money(t.discount_cents))}${st('Refunds',money(t.refunds_cents))}${st('Units sold',t.units)}${st('Average sale',money(t.sales?Math.round(t.sales_total_cents/t.sales):0))}</div>
  <div class="card"><h3>Net revenue by day</h3>${r.daily.map(d=>`<div class="row"><span class="dt">${esc(d.date)}</span><div class="bar"><i class="${d.net_cents<0?'neg':''}" style="width:${Math.round(Math.abs(d.net_cents)/max*100)}%"></i></div><span class="mut">${d.sales} sale${d.sales===1?'':'s'}${d.refunds_cents?` · refunds ${money(d.refunds_cents)}`:''}</span><b>${money(d.net_cents)}</b></div>`).join('')||'<p class="mut">No activity</p>'}</div>
  <div class="cols"><div class="card"><h3>By payment</h3>${tbl(['Method','Sales','Revenue'],r.by_payment.map(p=>`<tr><td>${esc(p.method)}</td><td>${p.sales}</td><td>${money(p.revenue_cents)}</td></tr>`).join(''))}</div>
  <div class="card"><h3>By cashier</h3>${tbl(['Cashier','Sales','Revenue'],r.by_cashier.map(p=>`<tr><td>${esc(p.username)}</td><td>${p.sales}</td><td>${money(p.revenue_cents)}</td></tr>`).join(''))}</div></div>
  <div class="card"><h3>Products sold <span class="mut">(before discounts)</span></h3>${tbl(['SKU','Product','Units','Revenue'],r.by_product.map(p=>`<tr><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${p.units}</td><td>${money(p.revenue_cents)}</td></tr>`).join(''))}</div>
  <p class="mut">Dates are UTC.</p>`;
}

/* ---------- Contacts (customers & suppliers) ---------- */
async function contacts(){
  const [cu,su]=await Promise.all([api('/customers'),api('/suppliers')]);
  V().innerHTML='<div id="c-customers"></div><div id="c-suppliers"></div>';
  section('customers','Customers',cu);section('suppliers','Suppliers',su);
}
function section(kind,title,rows){
  const box=$('#c-'+kind);let editing=null;
  box.innerHTML=`<div class="card"><h3>${title} (${rows.length})</h3><input class="q" placeholder="Search">
   <table><tr><th>Name</th><th>Email</th><th>Phone</th><th></th></tr><tbody></tbody></table><div class="hist"></div></div>
   <form class="card cf"><h3 class="ft"></h3><label>Name<input class="f1" required></label><label>Email<input class="f2" type="email"></label><label>Phone<input class="f3"></label>
   <button class="pri">Save</button> <button type="button" class="sm cancel">Cancel edit</button></form>`;
  const q=box.querySelector('.q'),tb=box.querySelector('tbody'),f=box.querySelector('.cf'),hi=box.querySelector('.hist');
  const one=title.slice(0,-1).toLowerCase();
  const setForm=r=>{editing=r;f.querySelector('.ft').textContent=r?'Edit '+r.name:'Add '+one;
    f.querySelector('.f1').value=r?r.name:'';f.querySelector('.f2').value=r?.email||'';f.querySelector('.f3').value=r?.phone||''};
  const draw=()=>{const s=q.value.toLowerCase();
    tb.innerHTML=rows.filter(r=>(r.name+' '+(r.email||'')+' '+(r.phone||'')).toLowerCase().includes(s)).map(r=>
      `<tr><td>${esc(r.name)}</td><td>${esc(r.email||'')}</td><td>${esc(r.phone||'')}</td><td><button class="sm" data-e="${r.id}">Edit</button>${kind==='customers'?` <button class="sm" data-h="${r.id}">Purchases</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4" class="mut">None</td></tr>';
    tb.querySelectorAll('[data-e]').forEach(b=>b.onclick=()=>setForm(rows.find(r=>r.id===+b.dataset.e)));
    tb.querySelectorAll('[data-h]').forEach(b=>b.onclick=async()=>{try{const s=await api('/customers/'+b.dataset.h+'/sales');
      hi.innerHTML=`<p><b>Purchases</b> (${s.length})</p>`+(s.map(x=>`<div class="row"><span>Sale #${x.id} · ${esc(x.created_at)}</span><span>${esc(x.payment_method)}</span><b>${money(x.total_cents)}</b></div>`).join('')||'<p class="mut">No purchases yet</p>')}catch(e){toast(e.message,1)}})};
  q.oninput=draw;box.querySelector('.cancel').onclick=()=>setForm(null);
  f.onsubmit=async e=>{e.preventDefault();const g=c=>f.querySelector(c).value;
    try{if(editing)await api(`/${kind}/${editing.id}`,{method:'PATCH',body:{name:g('.f1'),email:g('.f2'),phone:g('.f3')}});
        else await api(`/${kind}`,{method:'POST',body:{name:g('.f1'),email:g('.f2')||null,phone:g('.f3')||null}});
      toast('Saved');contacts()}catch(x){toast(x.message,1)}};
  setForm(null);draw();
}

/* ---------- Audit log (admin) ---------- */
const AUDIT_ACTIONS=['login','login.failed','product.create','product.update','stock.adjust','po.create','po.receive','sale.return','user.create','user.deactivate','user.activate','user.password_change','user.password_change_failed','user.password_reset','till.open','till.movement','till.close','till.force_close'];
async function auditV(){
  V().innerHTML=`<div class="card"><div class="cols"><label>From<input type="date" id="au1"></label><label>To<input type="date" id="au2"></label>
   <label>Action<select id="au3"><option value="">All actions</option>${AUDIT_ACTIONS.map(a=>`<option>${a}</option>`).join('')}</select></label>
   <label>User<input id="au4" placeholder="exact username"></label></div><button class="sm" id="au5">Search</button></div>
   <div class="card"><table><tr><th>When (UTC)</th><th>User</th><th>Action</th><th>Item</th><th>Details</th></tr><tbody id="aut"></tbody></table><button class="sm" id="aum" hidden>Load more</button></div>`;
  let before=null;
  const det=d=>d&&typeof d==='object'?Object.entries(d).map(([k,v])=>k+': '+(v&&typeof v==='object'?JSON.stringify(v):v)).join(' · '):String(d);
  const load=async append=>{
    const p=new URLSearchParams();[['from','#au1'],['to','#au2'],['action','#au3'],['username','#au4']].forEach(([k,s])=>{if($(s).value.trim())p.set(k,$(s).value.trim())});
    if(append&&before)p.set('before',before);p.set('limit','50');
    try{const r=await api('/audit?'+p);before=r.next_before;
      const rows=r.entries.map(e=>`<tr><td class="mut">${esc(e.at)}</td><td>${esc(e.username||'—')}</td><td>${esc(e.action)}</td><td>${esc(e.entity)}${e.entity_id!=null?' #'+e.entity_id:''}</td><td>${esc(det(e.details))}</td></tr>`).join('');
      $('#aut').innerHTML=(append?$('#aut').innerHTML:'')+(rows||(append?'':'<tr><td colspan="5" class="mut">No entries</td></tr>'));$('#aum').hidden=!before}
    catch(x){toast(x.message,1)}};
  $('#au5').onclick=()=>load(false);$('#aum').onclick=()=>load(true);load(false);
}

/* ---------- Users & account ---------- */
async function usersV(){
  const us=await api('/users'),shops=await api('/branches');
  V().innerHTML=`<div class="card"><table><tr><th>User</th><th>Role</th><th>Status</th><th>Sells at</th><th></th></tr>${us.map(u=>`<tr><td>${esc(u.username)}</td><td>${esc(u.role)}</td><td>${u.active?'active':'disabled'}</td><td>${u.role==='cashier'?`<select data-branch="${u.id}"><option value="">Main Branch</option>${shops.map(b=>`<option value="${b.id}" ${b.id===u.branch_id?'selected':''}>${esc(b.name)}</option>`).join('')}</select>`:'Any branch'}</td><td>${u.username===user?'<span class="mut">you</span>':`<button class="sm" data-uid="${u.id}" data-on="${u.active?1:0}">${u.active?'Deactivate':'Activate'}</button>`}</td></tr>`).join('')}</table></div>
  <div class="cols"><form class="card" id="uf"><h3>New user</h3><label>Username<input id="u1" required></label><label>Password (10+)<input id="u2" type="password" minlength="10" required></label><label>Role<select id="u3"><option>cashier</option><option>manager</option><option>admin</option></select></label><button class="pri">Create user</button></form>
  <form class="card" id="rf2"><h3>Reset password</h3><label>User<select id="r1">${us.filter(u=>u.username!==user).map(u=>`<option value="${u.id}">${esc(u.username)}</option>`).join('')}</select></label><label>New password (10+)<input id="r2" type="password" minlength="10" required></label><button class="pri">Reset password</button></form></div>`;
  $('#uf').onsubmit=async e=>{e.preventDefault();try{await api('/users',{method:'POST',body:{username:$('#u1').value,password:$('#u2').value,role:$('#u3').value}});toast('User created');usersV()}catch(x){toast(x.message,1)}};
  $('#rf2').onsubmit=async e=>{e.preventDefault();try{await api('/users/'+$('#r1').value+'/password',{method:'POST',body:{password:$('#r2').value}});toast('Password reset');$('#r2').value=''}catch(x){toast(x.message,1)}};
  document.querySelectorAll('[data-branch]').forEach(s=>s.onchange=async()=>{try{await api('/users/'+s.dataset.branch+'/branch',{method:'POST',body:{branch_id:s.value?+s.value:null}});toast('Branch saved')}catch(x){toast(x.message,1);usersV()}});
  document.querySelectorAll('[data-uid]').forEach(b=>b.onclick=async()=>{try{await api('/users/'+b.dataset.uid+(b.dataset.on==='1'?'/deactivate':'/activate'),{method:'POST'});usersV()}catch(x){toast(x.message,1)}});
}
async function acct(){
  const me=await api('/me');
  V().innerHTML=`<div class="cols"><form class="card" id="cf" style="max-width:380px"><h3>Change password</h3>
   <label>Current password<input id="c1" type="password" required></label><label>New password (10+)<input id="c2" type="password" minlength="10" required></label>
   <button class="pri">Change password</button></form>
   <form class="card" id="email-form" style="max-width:420px"><h3>Recovery email</h3><label>Email address<input id="account-email" type="email" autocomplete="email" required></label><label>Current password<input id="account-email-password" type="password" autocomplete="current-password" required></label><button class="pri">Save email</button></form></div>`;
  $('#account-email').value=me.email||'';
  $('#cf').onsubmit=async e=>{e.preventDefault();try{await api('/me/password',{method:'POST',body:{current:$('#c1').value,new:$('#c2').value}});toast('Password changed. Sign in again.');signOut()}catch(x){toast(x.message,1)}};
  $('#email-form').onsubmit=async e=>{e.preventDefault();try{await api('/me/email',{method:'POST',body:{email:$('#account-email').value.trim(),password:$('#account-email-password').value}});$('#account-email-password').value='';toast('Email saved')}catch(x){toast(x.message,1)}};
}
/* ---------- Platform owner (/platform) ---------- */
let ownerToken=sessionStorage.getItem('ot');
async function ownerApi(path,body){
  const r=await realFetch('/platform/api/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(ownerToken?{Authorization:'Bearer '+ownerToken}:{})},body:body?JSON.stringify(body):undefined});
  const j=await r.json().catch(()=>({}));
  if(r.status===401&&ownerToken){ownerToken=null;sessionStorage.removeItem('ot');ownerLogin()}
  if(!r.ok)throw new Error(r.status===401?'Sign in failed or expired':j.error||r.statusText);
  return j;
}
function ownerLogin(){
  $('#app').innerHTML=`<form class="card login" id="of"><h3>Platform owner</h3><label>Owner email<input id="ou" type="email" autocomplete="username" required></label><label>Password<input id="op" type="password" autocomplete="current-password" required></label><button class="pri">Sign in</button></form>`;
  $('#of').onsubmit=async e=>{e.preventDefault();try{const r=await ownerApi('login',{username:$('#ou').value,password:$('#op').value});ownerToken=r.token;sessionStorage.setItem('ot',ownerToken);ownerView()}catch(x){toast(x.message,1)}};
}
async function ownerView(){
  let list,log;try{[list,log]=await Promise.all([ownerApi('clients'),ownerApi('audit')])}catch(x){return toast(x.message,1)}
  const n=v=>v??'?',options=list.map(c=>`<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('');
  const field=(label,id,attrs)=>`<label>${label}<input id="${id}" ${attrs} required></label>`;
  const newPw='type="password" minlength="10" autocomplete="new-password"';
  const clientOptions=list.filter(c=>c.code!=='main').map(c=>`<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('');
  const state=c=>!c.active?'deactivated':c.expired?'expired':'active';
  const stats=[['Businesses',list.length],['Active',list.filter(c=>state(c)==='active').length],['Expired',list.filter(c=>state(c)==='expired').length],['Deactivated',list.filter(c=>!c.active).length]];
  $('#app').innerHTML=`<header><div class="brand-lockup"><span class="brand-mark">T</span><span class="brand-name"><strong>TradeCore</strong><small>PLATFORM</small></span></div>
  <nav><button type="button" data-go="owner-clients">Clients</button><button type="button" data-go="owner-manage">Manage</button><button type="button" data-go="owner-activity">Activity</button></nav>
  <div class="who">Platform owner</div><button id="out" type="button">Sign out</button></header>
  <main class="owner">
  <div class="stats">${stats.map(([label,v])=>`<div class="stat"><b>${v}</b><span>${label}</span></div>`).join('')}</div>
  <section class="card" id="owner-clients"><div class="owner-head"><h3>Clients</h3><input id="cs" type="search" placeholder="Search by name or code" aria-label="Search clients"></div>
  <div class="owner-table"><table><tr><th>Business</th><th>Code</th><th>Added</th><th class="num">Users</th><th class="num">Sales, 30 days</th><th>Last sale</th><th>Plan</th><th>Paid until</th><th>Status</th><th></th></tr>${list.map(c=>`<tr data-row="${esc((c.name+' '+c.code).toLowerCase())}"><td><b>${esc(c.name)}</b></td><td>${esc(c.code)}</td><td>${esc(c.created)}</td><td class="num">${n(c.users)}</td><td class="num">${n(c.sales_30d)}</td><td>${esc(c.last_sale||'none')}</td><td>${esc(c.plan)}</td><td>${esc(c.paid_until||'no expiry')}</td><td><span class="pill ${state(c)}">${state(c)}</span></td><td>${c.code==='main'?'':`<button class="sm" type="button" data-code="${esc(c.code)}" data-on="${c.active?1:0}">${c.active?'Deactivate':'Activate'}</button>`}</td></tr>`).join('')}</table></div></section>
  <div class="owner-lower"><div class="owner-forms" id="owner-manage">
  <form class="card" id="nc"><h3>Add client</h3>${field('Business name','n1','')}${field('Business code','n2','pattern="[a-z][a-z0-9_]{1,29}"')}${field('Their email','n3','type="email"')}<button class="pri">Add and send invite</button><p class="mut" id="invite-note" role="status"></p></form>
  <form class="card" id="bill-client"><h3>Billing</h3><label>Client<select id="b1">${clientOptions}</select></label><label>Plan<input id="b2" maxlength="60"></label><label>Paid until (blank for no expiry)<input id="b3" type="date"></label><button class="pri">Save billing</button></form>
  <form class="card" id="iv"><h3>Send a new invite</h3><label>Client<select id="i1">${clientOptions}</select></label>${field('Their email','i2','type="email"')}<button class="pri">Send invite</button></form>
  <form class="card" id="ra"><h3>Reset a client's admin password</h3><label>Client<select id="a1">${options}</select></label>${field('New password (10+)','a2',newPw)}<button class="pri">Reset password</button></form>
  <form class="card owner-wide" id="op-form"><h3>Change your password</h3><div class="owner-pair">${field('Current password','p0','type="password" autocomplete="current-password"')}${field('New password (10+)','p1',newPw)}</div><button class="pri">Change password</button></form></div>
  <section class="card owner-log" id="owner-activity"><h3>Recent activity</h3><p class="mut">Last 50, Nairobi time</p><ul>${log.map(a=>`<li><b>${esc(a.action)}</b> ${esc(a.code||'')}<small>${esc(a.at)}</small></li>`).join('')}</ul></section></div></main>`;
  document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.go).scrollIntoView?.({behavior:'smooth',block:'start'}));
  $('#cs').oninput=()=>{const q=$('#cs').value.trim().toLowerCase();document.querySelectorAll('[data-row]').forEach(r=>r.hidden=!r.dataset.row.includes(q))};
  const fill=()=>{const c=list.find(x=>x.code===$('#b1').value);$('#b2').value=c?.plan||'';$('#b3').value=c?.paid_until||''};
  $('#b1').onchange=fill;fill();
  $('#bill-client').onsubmit=async e=>{e.preventDefault();if(!$('#b1').value)return;try{await ownerApi('clients/'+$('#b1').value+'/billing',{plan:$('#b2').value,paid_until:$('#b3').value||null});toast('Billing saved');ownerView()}catch(x){toast(x.message,1)}};
  $('#op-form').onsubmit=async e=>{e.preventDefault();try{await ownerApi('password',{current:$('#p0').value,password:$('#p1').value});toast('Password changed. Sign in again.');ownerToken=null;sessionStorage.removeItem('ot');ownerLogin()}catch(x){toast(x.message,1)}};
  const invited=r=>r.sent?'Invite sent to '+r.email:'Email not sent. Give them this link (48 hours): '+location.origin+r.link;
  const after=async r=>{const msg=invited(r);await ownerView();$('#invite-note').textContent=msg};
  $('#nc').onsubmit=async e=>{e.preventDefault();const b=$('#nc button');b.disabled=true;try{await after(await ownerApi('clients',{name:$('#n1').value,code:$('#n2').value,email:$('#n3').value}))}catch(x){toast(x.message,1);b.disabled=false}};
  $('#iv').onsubmit=async e=>{e.preventDefault();if(!$('#i1').value)return;try{await after(await ownerApi('clients/'+$('#i1').value+'/invite',{email:$('#i2').value}))}catch(x){toast(x.message,1)}};
  $('#ra').onsubmit=async e=>{e.preventDefault();try{await ownerApi('clients/'+$('#a1').value+'/admin-password',{password:$('#a2').value});toast('Password reset');$('#a2').value=''}catch(x){toast(x.message,1)}};
  // Deactivating takes two clicks, so a slip does not lock a business out.
  document.querySelectorAll('[data-code]').forEach(b=>b.onclick=async()=>{const on=b.dataset.on==='1';if(on&&!b.dataset.sure){b.dataset.sure=1;b.textContent='Click again to deactivate';return}try{await ownerApi('clients/'+b.dataset.code+(on?'/deactivate':'/activate'),{});ownerView()}catch(x){toast(x.message,1)}});
  $('#out').onclick=async()=>{try{await ownerApi('logout',{})}catch(e){}ownerToken=null;sessionStorage.removeItem('ot');ownerLogin()};
}

// POS camera barcode scanner
let posCameraStream=null,posCameraFrame=0,posCameraBusy=false;
function stopPosCamera(){
  if(posCameraFrame)cancelAnimationFrame(posCameraFrame);
  posCameraFrame=0;posCameraBusy=false;
  if(posCameraStream){posCameraStream.getTracks().forEach(track=>track.stop());posCameraStream=null;}
  const video=$('#pos-camera-video');if(video){video.pause();video.srcObject=null;video.hidden=true;}
  const button=$('#pos-camera-toggle');if(button){button.textContent='Scan with camera';button.disabled=false;}
}
async function startPosCamera(){
  const button=$('#pos-camera-toggle'),video=$('#pos-camera-video'),status=$('#pos-camera-status');
  if(!button||!video||!status)return;
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){
    status.textContent='Camera needs HTTPS. Use a scanner or type.';
    return;
  }
  if(!('BarcodeDetector' in window)){
    status.textContent='Camera scanning not supported. Use a scanner or type.';
    return;
  }
  try{
    video.hidden=false;
    const supported=await BarcodeDetector.getSupportedFormats();
    const formats=['ean_13','ean_8','upc_a','upc_e','code_128','code_39','qr_code'].filter(f=>supported.includes(f));
    if(!formats.length){status.textContent='Camera scanning not supported';return;}
    const detector=new BarcodeDetector({formats});
    button.disabled=true;status.textContent='Starting camera…';
    posCameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    video.srcObject=posCameraStream;await video.play();
    button.textContent='Stop camera';button.disabled=false;status.textContent='Point at a barcode';
    const scan=async()=>{
      if(!posCameraStream||posCameraBusy)return;
      try{
        if(video.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA){
          const codes=await detector.detect(video);
          if(codes.length){
            const code=String(codes[0].rawValue||'').trim();
            if(code){
              posCameraBusy=true;stopPosCamera();
              const search=$('#q');if(search)search.value=code;
              const lower=code.toLowerCase(),active=prods.filter(p=>p.active);
              const hit=active.find(p=>(p.barcode||'')===code||p.sku.toLowerCase()===lower);
              if(hit){addToCart(hit.id);drawGrid();toast('Added '+hit.name);}
              else{drawGrid();toast('No match: '+code,1);if(search)search.focus();}
              return;
            }
          }
        }
      }catch(e){status.textContent='Could not read. Try again.';}
      if(posCameraStream)posCameraFrame=requestAnimationFrame(scan);
    };
    posCameraFrame=requestAnimationFrame(scan);
  }catch(e){
    stopPosCamera();
    status.textContent=e.name==='NotAllowedError'?'Camera blocked. Allow it in browser settings.':'Camera could not start: '+(e.message||e.name);
  }
}
function installPosCamera(){
  const search=$('.pos-search');if(!search||$('#pos-camera-toggle'))return;
  const actions=document.createElement('div');actions.className='pos-camera-actions';
  actions.innerHTML='<button class="sm" id="pos-camera-toggle" type="button">Scan with camera</button>';
  search.append(actions);
  const panel=document.createElement('div');panel.className='pos-camera';panel.innerHTML='<video id="pos-camera-video" playsinline muted hidden></video><p class="mut" id="pos-camera-status" aria-live="polite">Camera is off.</p>';
  search.insertAdjacentElement('afterend',panel);
  $('#pos-camera-toggle').onclick=()=>{if(posCameraStream){stopPosCamera();$('#pos-camera-status').textContent='Camera is off.';}else startPosCamera();};
}
// Long product and supplier lists get a filter box.
function searchable(sel){
  if(!sel||sel.dataset.filtered||sel.options.length<9)return;
  sel.dataset.filtered='1';
  const all=[...sel.options],box=document.createElement('input');
  box.type='search';box.placeholder='Type to filter';box.setAttribute('aria-label','Filter choices');
  box.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
  box.oninput=()=>{
    const q=box.value.trim().toLowerCase(),keep=sel.value,hits=all.filter(o=>o.text.toLowerCase().includes(q));
    sel.replaceChildren(...(hits.length?hits:all));
    if([...sel.options].some(o=>o.value===keep))sel.value=keep;else sel.dispatchEvent(new Event('change'));
  };
  sel.before(box);
}
new MutationObserver(()=>['a1','e1','o1','o2','btp'].forEach(id=>searchable(document.getElementById(id)))).observe($('#app'),{childList:true,subtree:true});
location.pathname==='/platform'?(ownerToken?ownerView():ownerLogin()):token?appView(startTab()):loginView();
