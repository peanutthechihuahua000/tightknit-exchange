import { supabase } from './supabaseClient.js';
import { startCardPayment, startPayoutSetup } from './payments.js';
import { esc, busy, dotsHtml } from './auth.js';

// A "deal" is how the app knows something began and finished:
//   requested -> (other person accepts) -> active
//   active -> (either person taps Mark finished) -> awaiting confirmation
//   awaiting -> (the other person confirms) -> completed
// Only then does each person get ONE optional rating prompt for the other,
// in the department they played (seller/buyer, provider/client,
// employer/employee, driver/client). Nobody has to use this — people can
// always just contact each other off Tightknit Exchange and skip it.

export async function createDeal({myId, otherId, myRole, otherRole, kind, title, paymentMethod='card', amountCents=null, tradeOffer=null, pickupAddress=null}){
  const {data, error} = await supabase.from('deals').insert({
    party_a: myId, party_b: otherId, role_a: myRole, role_b: otherRole,
    kind, title, status: 'requested',
    payment_method: paymentMethod, amount_cents: amountCents, trade_offer: tradeOffer
  }).select().single();
  if(error) throw error;
  if(kind==='delivery' && pickupAddress){
    const {error:pickErr} = await supabase.rpc('set_delivery_pickup',{p_deal:data.id,p_address:pickupAddress});
    if(pickErr) console.warn('Pickup address not saved (run v101 SQL):', pickErr.message);
  }
  return data;
}

export function dealButtonHtml(label, attrs){
  return `<button class="btn sm primary" data-deal ${attrs}>${label}</button>`;
}

export function wireDealButtons(root, myId, onDone, isGuest=false){
  root.querySelectorAll('[data-deal]').forEach(b=>b.addEventListener('click', async ()=>{
    b.disabled = true;
    try{
      const payInfo = await fetchPayInfo(b.dataset.other, b.dataset);
      const choice = await choosePayment(b.dataset.title, b.dataset.kind, b.dataset.amount ? parseFloat(b.dataset.amount) : null, {guest:isGuest, payInfo});
      if(!choice){ b.disabled = false; return; }
      busy(b);
      await createDeal({
        myId, otherId: b.dataset.other, myRole: b.dataset.myrole,
        otherRole: b.dataset.otherrole, kind: b.dataset.kind, title: b.dataset.title,
        paymentMethod: choice.method, amountCents: choice.amountCents, tradeOffer: choice.tradeOffer, pickupAddress: choice.pickupAddress
      });
      delete b.dataset.busy; delete b.dataset.label; b.removeAttribute('aria-busy'); b.textContent = 'Requested ✓ — see Neighbors';
      if(onDone) onDone();
    }catch(err){ busy(b,false); alert(err.message); }
  }));
}


// v117: fewer taps. Card: Picked up -> Arrived -> Complete.
// Cash/trade: Got payment/trade first, then the same three.
const DELIVERY_STEPS = {
  card:   ['picked_up','arrived','complete'],
  cash:   ['got_payment','picked_up','arrived','complete'],
  barter: ['got_payment','picked_up','arrived','complete'],
  cashapp:['got_payment','picked_up','arrived','complete'],
  venmo:  ['got_payment','picked_up','arrived','complete'],
  zelle:  ['got_payment','picked_up','arrived','complete']
};
export const PAY_LABEL = {card:'card',cash:'cash',barter:'trade',cashapp:'Cash App',venmo:'Venmo',zelle:'Zelle'};
// Seller/provider payment handles + which direct-pay apps they accept.
// Listing checkboxes ride on the button dataset; otherwise the
// profile's provider checkboxes decide.
export async function fetchPayInfo(userId, dataset={}){
  const {data} = await supabase.from('profiles')
    .select('cashapp,venmo,zelle,accept_cashapp,accept_venmo,accept_zelle')
    .eq('id', userId).maybeSingle();
  if(!data) return {};
  const info={};
  for(const m of ['cashapp','venmo','zelle']){
    const flag = dataset['accept'+m[0].toUpperCase()+m.slice(1)];
    info[m] = { handle:(data[m]||'').trim(),
      accepted: flag!==undefined ? flag==='1' : !!data['accept_'+m] };
  }
  return info;
}
const STEP_LABEL = {
  picked_up:'Picked up', arrived:'Arrived', complete:'Complete',
  got_payment:'Got payment/trade'
};
// Old in-flight deliveries may sit on a removed step; fold them forward.
function normStep(deal){
  const seq = DELIVERY_STEPS[deal.payment_method] || DELIVERY_STEPS.card;
  const s = deal.delivery_step;
  if(seq.includes(s)) return s;
  if(s==='depart_buyer' || s==='arrive_buyer') return seq[0];
  if(s==='depart_pickup' || s==='arrive_pickup') return 'picked_up';
  if(s==='depart_dropoff' || s==='arrive_dropoff') return 'arrived';
  return seq[0];
}
export const PAYER_ROLES = ['buyer','client','employer'];
const rateSkipKey = id => 'tk-rate-skip-' + id;


// ---- Money: always shown/typed as $Dollars.cents ----
export const fmtMoney = n => '$' + Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export const parseMoney = v => { const n=parseFloat(String(v??'').replace(/[^0-9.]/g,'')); return isNaN(n)?NaN:n; };
// Numeric keyboard + auto-format while typing, full $Dollars.cents on blur.
export function wireMoneyInput(el){
  if(!el || el.dataset.moneyWired) return el;
  el.dataset.moneyWired='1';
  el.setAttribute('inputmode','decimal');
  el.setAttribute('autocomplete','off');
  if(el.value) { const n=parseMoney(el.value); el.value = isNaN(n)?'':fmtMoney(n); }
  el.addEventListener('input', ()=>{
    let v=el.value.replace(/[^0-9.]/g,'');
    const dot=v.indexOf('.');
    if(dot>=0) v=v.slice(0,dot+1)+v.slice(dot+1).replace(/\./g,'').slice(0,2);
    if(!v){ el.value=''; return; }
    const [d,c]=v.split('.');
    const dollars=(d.replace(/^0+(?=\d)/,'')||'0').replace(/\B(?=(\d{3})+(?!\d))/g,',');
    el.value='$'+dollars+(c!==undefined?'.'+c:'');
  });
  el.addEventListener('blur', ()=>{ const n=parseMoney(el.value); el.value=isNaN(n)?'':fmtMoney(n); });
  return el;
}
export const wireMoneyInputs = root => root.querySelectorAll('input[data-money]').forEach(wireMoneyInput);

// Big green amount on its own line, right under the deal title.
export const amountHtml = d => d.amount_cents ? `<div style="color:#16a34a;font-weight:800;font-size:28px;line-height:1.2">${fmtMoney(d.amount_cents/100)}</div>` : '';
const roleName = r => ({provider:'Provider',client:'Client',buyer:'Buyer',seller:'Seller',driver:'Driver',employer:'Employer',employee:'Employee'}[r]||r);

export async function promptRating(deal, myId){
  const otherId = deal.party_a === myId ? deal.party_b : deal.party_a;
  const otherRole = deal.party_a === myId ? deal.role_b : deal.role_a;
  const {data: prof} = await supabase.from('profiles').select('display_name').eq('id', otherId).single();
  const name = prof ? prof.display_name : 'your neighbor';
  return new Promise(resolve=>{
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card">
      <h2>Finished ✓</h2>
      <p>How was ${esc(name)} as your ${roleName(otherRole).toLowerCase()}?</p>
      <div data-stars style="font-size:38px;color:#f5b301;cursor:pointer">${[1,2,3,4,5].map(i=>`<span data-star="${i}">★</span>`).join('')}</div>
      <div class="err" data-err></div>
      <button class="btn" data-skip>Skip</button>
    </div>`;
    document.body.appendChild(overlay); wireMoneyInputs(overlay);
    const els = overlay.querySelectorAll('[data-star]');
    els.forEach(el=>el.addEventListener('click', async ()=>{
      const chosen = Number(el.dataset.star);
      els.forEach(x=>x.style.opacity = Number(x.dataset.star)<=chosen?'1':'.25');
      overlay.querySelector('[data-skip]').disabled = true;
      const {error} = await supabase.from('ratings').insert({
        rater_id: myId, ratee_id: otherId, role: otherRole, stars: chosen, deal_id: deal.id
      });
      if(error && !/duplicate|unique/i.test(error.message)){
        overlay.querySelector('[data-err]').textContent = error.message;
        overlay.querySelector('[data-skip]').disabled = false; return;
      }
      overlay.remove(); resolve(true);
    }));
    overlay.querySelector('[data-skip]').addEventListener('click', ()=>{
      try{ localStorage.setItem(rateSkipKey(deal.id),'1'); }catch(e){}
      overlay.remove(); resolve(false);
    });
  });
}

const promptedThisLoad = new Set();
// Other party gets the rating popup on next load if unrated and not skipped.
export async function checkPendingRatings(myId){
  const [{data:deals},{data:ratings}] = await Promise.all([
    supabase.from('deals').select('*').or(`party_a.eq.${myId},party_b.eq.${myId}`)
      .eq('status','completed').order('created_at',{ascending:false}).limit(20),
    supabase.from('ratings').select('deal_id').eq('rater_id', myId)
  ]);
  const rated = new Set((ratings||[]).map(r=>r.deal_id));
  for(const d of (deals||[])){
    if(rated.has(d.id) || promptedThisLoad.has(d.id)) continue;
    try{ if(localStorage.getItem(rateSkipKey(d.id))) continue; }catch(e){}
    promptedThisLoad.add(d.id);
    await promptRating(d, myId);
  }
}

export function myDealsHtml(isGuest=false, services=''){
  return `<div class="wrap"><div class="card stack">
    ${services}
    ${isGuest?'':`<details><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Payments</summary>
      <div class="pay-btns">
        <button class="btn auto" id="payoutSetupBtn">💳 Set up</button>
        <button class="btn auto" id="payoutRemoveBtn">Remove</button>
      </div>
      <div class="pay-btns pay-btns-row">
        <button class="btn auto pay-brand cashapp" data-pay-handle="cashapp"><span class="pay-glyph">$</span>Cash App</button>
        <button class="btn auto pay-brand venmo" data-pay-handle="venmo"><span class="pay-glyph">V</span>Venmo</button>
        <button class="btn auto pay-brand zelle" data-pay-handle="zelle"><span class="pay-glyph">Z</span>Zelle</button>
      </div>
    </details>`}
    <details><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Activity</summary><div id="activityInbox" class="stack" style="margin-top:10px"><p class="small muted">${dotsHtml}</p></div></details>
    <details><summary style="font-size:1.25em;font-weight:700;cursor:pointer">My deals</summary><div id="myDeals" class="stack" style="margin-top:10px"><p class="small muted">${dotsHtml}</p></div></details>
  </div></div>`;
}

export function dealActionsHtml(d, myId, otherName, rated, isGuest=false){
    const otherId = d.party_a===myId?d.party_b:d.party_a;
    const myRole = d.party_a===myId?d.role_a:d.role_b;
    const iRequested = d.party_a===myId;
    const names={}; names[otherId]=otherName;
    let actions = '';
    if(d.status==='requested' && !iRequested)
      actions = `<button class="btn sm primary" data-deal-act="accept" data-id="${d.id}">Accept — start</button> <button class="btn sm" data-deal-act="decline" data-id="${d.id}">Decline</button>`;
    else if(d.status==='requested')
      actions = `<span class="pill">Waiting for ${esc(names[otherId]||'them')} to accept</span> <button class="btn sm" data-deal-act="cancel" data-id="${d.id}">Cancel</button>`;
    else if(d.status==='active' && d.payment_method==='card' && d.amount_cents && !d.paid)
      actions = `<span class="pill">Payment first, then mark finished</span> <button class="btn sm" data-deal-act="cancel" data-id="${d.id}">Cancel deal</button>`;
    else if(d.status==='active')
      actions = `<button class="btn sm primary" data-deal-act="finish" data-id="${d.id}">Mark finished</button> <button class="btn sm" data-deal-act="cancel" data-id="${d.id}">Cancel deal</button>`;
    else if(d.status==='awaiting_confirmation' && d.payment_method==='card' && d.amount_cents && !d.paid)
      actions = `<span class="pill">Payment first, then confirm finished</span> <button class="btn sm" data-deal-act="cancel" data-confirm-cancel="1" data-id="${d.id}">Cancel</button>`;
    else if(d.status==='awaiting_confirmation' && d.finished_by!==myId)
      actions = `<button class="btn sm primary" data-deal-act="confirm" data-id="${d.id}">${PAYER_ROLES.includes(myRole) && d.payment_method!=='card' ? 'Confirm paid & finished' : 'Confirm finished'}</button> <button class="btn sm" data-deal-act="cancel" data-confirm-cancel="1" data-id="${d.id}">Cancel</button>`;
    else if(d.status==='awaiting_confirmation')
      actions = `<span class="pill">Waiting for ${esc(names[otherId]||'them')} to confirm it's finished</span> <button class="btn sm" data-deal-act="cancel" data-confirm-cancel="1" data-id="${d.id}">Cancel</button>`;
    else if(d.status==='completed' && !d.paid)
      actions = `<button class="btn sm" data-deal-act="cancel" data-confirm-cancel="1" data-id="${d.id}">Cancel</button>`;
    // completed: rating is a center-screen popup, not a button. Only a
    // legacy unpaid card deal / missing amount still prompts here (Neighbors).
    if(d.kind==='delivery' && myRole==='driver' && d.status==='active'){
      if(d.payment_method==='card' && d.amount_cents && !d.paid){
        actions = `<span class="pill">Waiting for card payment</span>`;
      } else {
        const step = normStep(d);
        actions = `<button class="btn sm" data-delivery-map="${d.id}">🗺 Map</button> <button class="btn sm primary" data-delivery-step="${d.id}">${STEP_LABEL[step]||'Next'}</button>`;
      }
    }
    if(d.kind==='delivery' && myRole!=='driver' && d.status==='active')
      actions = `<span class="pill">Delivery in progress</span> <button class="btn sm" data-deal-act="cancel" data-id="${d.id}">Cancel deal</button>`;
    const payerRoles = PAYER_ROLES;
    if(!isGuest && d.payment_method==='card' && d.amount_cents && !d.paid && payerRoles.includes(myRole) && ['active','awaiting_confirmation','completed'].includes(d.status)){
      const fee = Math.round(d.amount_cents*0.029)+30+Math.round(d.amount_cents*0.02);
      actions += `${actions?' ':''}<button class="btn sm primary" data-deal-act="pay" data-id="${d.id}">💳 Pay $${((d.amount_cents+fee)/100).toFixed(2)} by card</button>`;
    }
    // v140: Cash App / Venmo / Zelle pay button appears only after the
    // other person accepts (active), same as card. Before that the buyer
    // only picks the app in the request screen; nobody should pay a
    // seller who has not accepted yet.
    if(['cashapp','venmo','zelle'].includes(d.payment_method) && d.amount_cents && payerRoles.includes(myRole) && ['active','awaiting_confirmation'].includes(d.status)){
      actions += `${actions?' ':''}<button class="btn sm primary pay-brand ${d.payment_method}" data-deal-act="pay-app" data-id="${d.id}">Pay ${fmtMoney(d.amount_cents/100)} on ${PAY_LABEL[d.payment_method]}</button>`;
    }
    if(!d.amount_cents && d.payment_method!=='barter' && ['requested','active','awaiting_confirmation','completed'].includes(d.status))
      actions += `${actions?' ':''}<button class="btn sm" data-deal-act="set-amount" data-id="${d.id}">💲 Set amount</button>`;
    if(d.trade_offer) actions += `${actions?' ':''}<button class="btn sm" data-deal-act="view-trade" data-id="${d.id}">🤝 View trade</button>`;
    return actions;
}

export async function renderMyDeals(root, myId, onChanged){
  const payoutBtn = root.querySelector('#payoutSetupBtn');
  const removeBtn = root.querySelector('#payoutRemoveBtn');
  // Label is Set up until a payout account exists, then Edit; Remove only
  // shows once there is something to remove. Fetched without blocking the
  // rest of the Me tab.
  supabase.from('profiles').select('stripe_account_id').eq('id', myId).maybeSingle()
    .then(({data, error})=>{
      if(error || !payoutBtn || payoutBtn.dataset.busy) return;
      const setUp = !!(data && data.stripe_account_id);
      payoutBtn.innerHTML = setUp ? '💳 Edit' : '💳 Set up';
      if(removeBtn) removeBtn.style.display = setUp ? '' : 'none';
    });
  // Cash App / Venmo / Zelle handles buyers pay directly.
  const handleBtns = root.querySelectorAll('[data-pay-handle]');
  const labelHandles = handles => handleBtns.forEach(btn=>{
    const m = btn.dataset.payHandle, h = (handles[m]||'').trim();
    const glyph = {cashapp:'$',venmo:'V',zelle:'Z'}[m];
    btn.innerHTML = `<span class="pay-glyph">${glyph}</span>` + esc(PAY_LABEL[m] + (h ? ' ' + h : ' +'));
  });
  supabase.from('profiles').select('cashapp,venmo,zelle').eq('id', myId).maybeSingle()
    .then(({data})=>{ if(data) labelHandles(data); });
  handleBtns.forEach(btn=>btn.onclick = async ()=>{
    const m = btn.dataset.payHandle;
    const {data} = await supabase.from('profiles').select(m).eq('id', myId).maybeSingle();
    const cur = (data && data[m]) || '';
    const hint = m==='cashapp' ? 'Paste your Cash App link or type your $cashtag'
      : m==='venmo' ? 'Paste your Venmo link or type your @username'
      : 'Your Zelle email or phone number';
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left">
      <h2 style="margin-top:0;color:${{cashapp:'#00a344',venmo:'#008cff',zelle:'#6d1ed4'}[m]}">${{cashapp:'$',venmo:'V',zelle:'Z'}[m]} ${PAY_LABEL[m]}</h2>
      <label class="f">${hint}<input data-handle maxlength="120" value="${esc(cur)}" placeholder="${m==='zelle'?'email or phone':m==='cashapp'?'cash.app/$YourName':'venmo.com/u/YourName'}"></label>
      <div class="err" data-err></div>
      <button class="btn primary" data-save>Save</button>
      <button class="btn" data-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector('[data-handle]');
    input.focus();
    overlay.querySelector('[data-cancel]').onclick = ()=>overlay.remove();
    overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
    overlay.querySelector('[data-save]').onclick = async e=>{
      let val = input.value.trim();
      // Accept a pasted payment link and pull the handle out of it.
      const linkMatch = val.match(/(?:cash\.app\/|venmo\.com\/(?:u\/)?)([@$]?[A-Za-z0-9_.-]+)/i);
      if(linkMatch) val = linkMatch[1];
      if(val && m==='cashapp' && !val.startsWith('$')) val = '$' + val;
      if(val && m==='venmo' && !val.startsWith('@')) val = '@' + val;
      busy(e.currentTarget);
      const {error} = await supabase.from('profiles').update({[m]: val||null}).eq('id', myId);
      if(error){ overlay.querySelector('[data-err]').textContent = error.message; busy(e.currentTarget,false); return; }
      overlay.remove();
      const {data:fresh} = await supabase.from('profiles').select('cashapp,venmo,zelle').eq('id', myId).maybeSingle();
      if(fresh) labelHandles(fresh);
    };
  });
  if(payoutBtn) payoutBtn.onclick = async ()=>{
    busy(payoutBtn);
    try{ await startPayoutSetup(); }
    catch(e){ toast(e.message || 'Payout setup could not start.'); busy(payoutBtn,false); }
  };
  if(removeBtn) removeBtn.onclick = async ()=>{
    if(!confirm('Remove your payout info from Tightknit? You will not be able to receive card payments until you set it up again.')) return;
    busy(removeBtn);
    const {error} = await supabase.from('profiles').update({stripe_account_id:null}).eq('id', myId);
    if(error){ toast('Could not remove payout info: ' + error.message); busy(removeBtn,false); }
    else {
      toast('Payout info removed.');
      busy(removeBtn,false); removeBtn.style.display='none';
      if(payoutBtn) payoutBtn.innerHTML='💳 Set up';
    }
  };
  renderActivity(root, myId, onChanged);
  const box = root.querySelector('#myDeals');
  if(!box) return;
  // Records only — every action button lives on Neighbors (v117).
  const {data: deals, error} = await supabase.from('deals').select('*')
    .or(`party_a.eq.${myId},party_b.eq.${myId}`).order('created_at',{ascending:false}).limit(50);
  if(error){ box.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!deals.length){
    box.innerHTML = `<p class="small muted">No deals yet.</p>`;
    return;
  }
  const ids = [...new Set(deals.map(d=>d.party_a===myId?d.party_b:d.party_a))];
  const {data: profs} = await supabase.from('profiles').select('id,display_name').in('id', ids);
  const names = {}; (profs||[]).forEach(p=>names[p.id]=p.display_name);
  box.innerHTML = deals.map(d=>{
    const otherId = d.party_a===myId?d.party_b:d.party_a;
    const myRole = d.party_a===myId?d.role_a:d.role_b;
    let tradeHtml='';
    if(d.trade_offer){
      let offer=null; try{ offer=JSON.parse(d.trade_offer); }catch(e){}
      tradeHtml = `<details><summary class="small" style="cursor:pointer">🤝 Trade offer</summary>
        ${offer?`<div class="small"><b>${esc(offer.title||'')}</b>${offer.category?` · ${esc(offer.category)}`:''}${offer.value?` · ${esc(offer.value)}`:''}</div>
        ${(offer.photos||[]).length?`<div class="photo-grid">${offer.photos.map(u=>`<img src="${esc(u)}">`).join('')}</div>`:''}
        ${offer.description?`<p class="small">${esc(offer.description)}</p>`:''}`
        :`<p class="small">${esc(d.trade_offer)}</p>`}</details>`;
    }
    return `<div class="card stack" style="gap:4px">
      <div class="row between"><b>${esc(d.title)}</b><span class="pill">${esc(d.status.replace(/_/g,' '))}</span></div>
      ${amountHtml(d)}
      <div class="small muted">With <span class="notranslate">${esc(names[otherId]||'a neighbor')}</span> · you are the ${roleName(myRole).toLowerCase()}${d.payment_method?` · pay by ${esc(PAY_LABEL[d.payment_method]||d.payment_method)}`:''}${d.paid?' · PAID ✓':''} · ${new Date(d.created_at).toLocaleDateString()}</div>
      ${tradeHtml}
    </div>`;
  }).join('');
  checkPendingRatings(myId);
}

export async function renderActivity(root, myId, onChanged){
  const box=root.querySelector('#activityInbox'); if(!box) return;
  // v117: Activity is a log, not an inbox. No action buttons here —
  // anything needing a tap is on Neighbors, top, with the spinning border.
  const [{data:deals},{data:contacts},{data:apps},{data:myPosts}] = await Promise.all([
    supabase.from('deals').select('*').or(`party_a.eq.${myId},party_b.eq.${myId}`)
      .order('created_at',{ascending:false}).limit(50),
    supabase.from('contact_requests').select('*')
      .or(`requester_id.eq.${myId},target_id.eq.${myId}`).order('created_at',{ascending:false}).limit(30),
    supabase.from('job_applications').select('*, jobs!inner(id,title,owner_id)')
      .order('created_at',{ascending:false}).limit(50),
    supabase.from('posts').select('id,body').eq('author_id',myId).limit(100)
  ]);
  let comments=[];
  if(myPosts && myPosts.length){
    const r=await supabase.from('post_comments').select('*')
      .in('post_id', myPosts.map(p=>p.id)).neq('author_id',myId)
      .order('created_at',{ascending:false}).limit(50);
    comments=r.data||[]; // table may not exist until v117 SQL runs
  }
  const myApps=(apps||[]).filter(a=>a.jobs.owner_id===myId||a.applicant_id===myId);
  const ids=[...new Set([
    ...(deals||[]).map(d=>d.party_a===myId?d.party_b:d.party_a),
    ...(contacts||[]).map(c=>c.requester_id===myId?c.target_id:c.requester_id),
    ...myApps.map(a=>a.jobs.owner_id===myId?a.applicant_id:a.jobs.owner_id),
    ...comments.map(c=>c.author_id)])];
  const {data:profs}=ids.length?await supabase.from('profiles').select('id,display_name').in('id',ids):{data:[]};
  const names={}; (profs||[]).forEach(p=>names[p.id]=p.display_name);
  const postBody={}; (myPosts||[]).forEach(p=>postBody[p.id]=p.body);
  const entries=[]; // {when, line, details}
  const money=d=>d.amount_cents?fmtMoney(d.amount_cents/100):'';
  (deals||[]).forEach(d=>{
    const other=names[d.party_a===myId?d.party_b:d.party_a]||'a neighbor';
    const myRole=d.party_a===myId?d.role_a:d.role_b;
    const payer=PAYER_ROLES.includes(myRole);
    let line=null;
    if(d.status==='completed')
      line = d.paid && !payer ? `💳 Payment received ${money(d)} — ${d.title}`
        : payer ? `You purchased ${d.title}${money(d)?' for '+money(d):''}`
        : `Finished: ${d.title}${money(d)?' — '+money(d):''}`;
    else if(d.status==='cancelled') line=`Cancelled: ${d.title}`;
    else if(d.status==='awaiting_confirmation') line=`Waiting on confirmation: ${d.title} with ${other}`;
    else if(d.status==='active') line=`In progress: ${d.title} with ${other}`;
    else if(d.status==='requested') line = d.party_a===myId
      ? `Request sent: ${d.title} to ${other}` : `New request: ${d.title} from ${other}`;
    if(line) entries.push({when:d.created_at, line,
      details:`${d.title} · with ${other} · you are the ${roleName(myRole).toLowerCase()}${money(d)?' · '+money(d):''} · pay by ${PAY_LABEL[d.payment_method]||d.payment_method||''}${d.paid?' · PAID ✓':''} · ${d.status.replace(/_/g,' ')}`});
  });
  (contacts||[]).forEach(c=>{
    const other=names[c.requester_id===myId?c.target_id:c.requester_id]||'a neighbor';
    let line=null;
    if(c.status==='accepted') line = c.requester_id===myId
      ? `${other} shared contact info with you` : `You shared contact info with ${other}`;
    else if(c.status==='pending' && c.target_id===myId) line=`${other} asked for your contact info`;
    else if(c.status==='pending') line=`Contact request sent to ${other}`;
    if(line) entries.push({when:c.shared_at||c.created_at, line,
      details: c.status==='accepted' ? 'Shared contact info expires after 5 hours.' : 'Answer on the Neighbors tab.'});
  });
  myApps.forEach(a=>{
    const employer=a.jobs.owner_id===myId;
    const other=names[employer?a.applicant_id:a.jobs.owner_id]||'a neighbor';
    const stage=a.stage||'applied';
    let line=null;
    if(employer && stage==='applied') line=`${other} applied: ${a.jobs.title}`;
    else if(!employer && stage==='proceed') line=`${other} is reviewing your application: ${a.jobs.title}`;
    else if(!employer && stage==='interview_sent') line=`${other} approved you for an interview: ${a.jobs.title}`;
    else if(!employer && stage==='hire_sent') line=`You were hired: ${a.jobs.title}`;
    else if(employer && stage==='interview_accepted') line=`${other} accepted the interview: ${a.jobs.title}`;
    else if(employer && stage==='hired') line=`${other} accepted the job: ${a.jobs.title}`;
    else if(stage==='closed') line=`Application closed: ${a.jobs.title}`;
    if(!line) return;
    const info=stage==='hire_sent'||stage==='hired'?(a.hire_info||{}):(a.interview||{});
    const details=[a.jobs.title, 'with '+other,
      info.location?'📍 '+info.location:'', info.phone?'📞 '+info.phone:'',
      info.when?'🗓 '+new Date(info.when).toLocaleString():'',
      info.bring?'Bring: '+info.bring:'', info.wear?'Wear: '+info.wear:'',
      info.details||'', employer?(a.message||''):''].filter(Boolean).join(' · ');
    entries.push({when:a.created_at, line, details});
  });
  comments.forEach(c=>{
    const other=names[c.author_id]||'A neighbor';
    entries.push({when:c.created_at,
      line:`💬 ${other} replied to your post: ${c.body}`,
      details:`"${c.body}" — on your post: "${(postBody[c.post_id]||'').slice(0,140)}"`});
  });
  entries.sort((a,b)=>new Date(b.when)-new Date(a.when));
  box.innerHTML = entries.length ? entries.slice(0,60).map(e=>`
    <details class="card" style="padding:8px 12px">
      <summary style="cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.line)}</summary>
      <div class="small muted" style="margin-top:6px">${new Date(e.when).toLocaleString()}</div>
      <div class="small" style="margin-top:2px">${esc(e.details)}</div>
    </details>`).join('')
    : '<p class="small muted">Nothing yet.</p>';
}

// Payment choice: card is the default. Buyer/client covers the card fee
// (2.9% + 30c) so the seller/provider receives the full agreed amount.
function wireDeliveryButtons(box, deals, root, myId, onChanged){
  box.querySelectorAll('[data-delivery-step]').forEach(btn=>btn.onclick=async e=>{
    e.stopPropagation();
    const deal=deals.find(d=>d.id===btn.dataset.deliveryStep);
    const seq=DELIVERY_STEPS[deal.payment_method]||DELIVERY_STEPS.card;
    if(deal.payment_method==='card' && deal.amount_cents && !deal.paid){ alert('Waiting for card payment first.'); return; }
    const idx=Math.max(0, seq.indexOf(normStep(deal)));
    busy(btn);
    if(idx>=seq.length-1){
      await supabase.from('deals').update({status:'awaiting_confirmation',finished_by:myId,delivery_step:'done'}).eq('id',deal.id);
    } else {
      await supabase.from('deals').update({delivery_step:seq[idx+1]}).eq('id',deal.id);
    }
    if(onChanged) await onChanged();
  });
  box.querySelectorAll('[data-delivery-map]').forEach(btn=>btn.onclick=async e=>{
    e.stopPropagation();
    busy(btn);
    const deal=deals.find(d=>d.id===btn.dataset.deliveryMap);
    const step=deal?.delivery_step||'';
    const toPickup = ['depart_pickup','arrive_pickup','picked_up','got_payment','depart_buyer','arrive_buyer'].includes(step);
    let addr=null;
    if(toPickup){
      const {data} = await supabase.rpc('get_delivery_pickup',{p_deal:btn.dataset.deliveryMap});
      addr=data;
    }
    if(!addr){
      const {data} = await supabase.rpc('get_delivery_address',{p_deal:btn.dataset.deliveryMap});
      addr=data;
    }
    busy(btn,false);
    if(addr) window.open('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(addr),'_blank');
    else alert(toPickup?'No seller pickup address on file. Ask the buyer.':'No precise address on file for this delivery.');
  });
}
// v140: shown from the Neighbors card after the deal is accepted, so the
// Open link (amount prefilled) and Copy live where every other deal
// action lives, instead of on the request screen before acceptance.
export async function showPayApp(deal, myId){
  const m = deal.payment_method;
  const otherId = deal.party_a===myId ? deal.party_b : deal.party_a;
  const {data} = await supabase.from('profiles').select('cashapp,venmo,zelle').eq('id', otherId).maybeSingle();
  const handle = ((data && data[m]) || '').trim();
  if(!handle){ alert('They have not saved a ' + PAY_LABEL[m] + ' handle.'); return; }
  const amt = deal.amount_cents ? deal.amount_cents/100 : 0;
  const h = handle.replace(/^[@$]/,'');
  const link = m==='cashapp' ? `https://cash.app/$${encodeURIComponent(h)}${amt>0?'/'+amt.toFixed(2):''}`
    : m==='venmo' ? `https://venmo.com/u/${encodeURIComponent(h)}${amt>0?'?txn=pay&amount='+amt.toFixed(2):''}` : null;
  const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
  overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left">
    <h2 style="margin-top:0">Pay on ${PAY_LABEL[m]}</h2>
    <p>Pay ${amt>0?fmtMoney(amt):'the agreed amount'} to <b class="notranslate">${esc(handle)}</b> on ${PAY_LABEL[m]}.</p>
    <div class="row" style="gap:6px;flex-wrap:wrap">
      ${link?`<a class="btn pay-brand ${m}" style="text-decoration:none" href="${link}" target="_blank" rel="noopener">Open ${PAY_LABEL[m]}</a>`:''}
      <button class="btn" type="button" data-copy-handle>Copy</button>
      <button class="btn" type="button" data-close>Close</button>
    </div></div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-copy-handle]').onclick = async e=>{
    try{ await navigator.clipboard.writeText(handle); e.target.textContent='Copied ✓'; }catch(err){}
  };
  overlay.querySelector('[data-close]').onclick=()=>overlay.remove();
  overlay.addEventListener('click',e=>{ if(e.target===overlay) overlay.remove(); });
}
export function wireDealActions(container, deals, myId, names, rerender){
  container.querySelectorAll('[data-deal-act]').forEach(b=>b.addEventListener('click', async e=>{
    e.stopPropagation();
    const deal = deals.find(d=>d.id===b.dataset.id);
    const act = b.dataset.dealAct;
    if(act==='cancel' && b.dataset.confirmCancel && b.dataset.armed!=='1'){
      b.dataset.armed='1'; b.textContent='Are you sure? Tap again to cancel';
      setTimeout(()=>{ b.dataset.armed=''; b.textContent='Cancel'; },4000);
      return;
    }
    if(act==='view-trade' || act==='set-amount' || act==='pay-app') b.disabled = true; else busy(b);
    try{
      if(act==='set-amount'){ const ok=await setDealAmount(deal); b.disabled=false; if(ok && rerender) await rerender(); return; }
      else if(act==='view-trade'){ showTradeOffer(deal, names[deal.party_a===myId?deal.party_b:deal.party_a]); b.disabled=false; return; }
      else if(act==='pay'){ await startCardPayment(deal.id); return; }
      else if(act==='pay-app'){ await showPayApp(deal, myId); b.disabled=false; return; }
      else if(act==='accept'){
        if(deal.kind==='delivery'){
          const {data:claimed} = await supabase.rpc('claim_delivery',{p_deal:deal.id});
          if(!claimed) alert('Another driver already took this delivery.');
        } else {
          await supabase.from('deals').update({status:'active'}).eq('id', deal.id);
        }
      }
      else if(act==='decline' || act==='cancel'){
        const {data:cancelled,error:cancelErr} = await supabase.from('deals').update({status:'cancelled'}).eq('id', deal.id).select('id');
        if(cancelErr) throw cancelErr;
        if(!cancelled || !cancelled.length) throw new Error('Could not cancel that deal.');
      }
      else if(act==='finish'){
        const myRole=deal.party_a===myId?deal.role_a:deal.role_b;
        if(PAYER_ROLES.includes(myRole)){
          // Payer already paid / hands over cash or trade: done, no second confirm.
          await supabase.from('deals').update({status:'completed', finished_by:myId}).eq('id', deal.id);
          deal.status='completed'; await promptRating(deal, myId);
        } else {
          await supabase.from('deals').update({status:'awaiting_confirmation', finished_by:myId}).eq('id', deal.id);
        }
      }
      else if(act==='confirm'){
        await supabase.from('deals').update({status:'completed'}).eq('id', deal.id);
        deal.status='completed'; await promptRating(deal, myId);
      }
      else if(act==='rate') await promptRating(deal, myId);
      else if(act==='skip-rate'){ try{localStorage.setItem(rateSkipKey(deal.id),'1');}catch(e){} b.closest('[data-deal-prompt]')?.remove(); return; }
      if(rerender) await rerender();
    }catch(err){ alert(err.message); busy(b,false); }
  }));
  wireDeliveryButtons(container, deals, null, myId, rerender);
}
export function showTradeOffer(deal, otherName){
  let offer=null; try{ offer=JSON.parse(deal.trade_offer); }catch(e){}
  const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
  overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
    <h2 style="margin-top:0">🤝 Trade offer</h2>
    <p class="small muted">${esc(deal.title)} · with ${esc(otherName||'a neighbor')}</p>
    ${offer?`<div class="card stack" style="gap:4px">
      <b>${esc(offer.title||'')}</b>
      <div class="small muted">${esc(offer.category||'')}${offer.value?' · '+esc(offer.value):''}</div>
      ${(offer.photos||[]).length?`<div class="photo-grid">${offer.photos.map(u=>`<img src="${esc(u)}">`).join('')}</div>`:''}
      <p>${esc(offer.description||'')}</p></div>`
    :`<p>${esc(deal.trade_offer||'')}</p>`}
    <button class="btn primary" data-close>Close</button></div>`;
  document.body.appendChild(overlay); wireMoneyInputs(overlay);
  overlay.querySelector('[data-close]').onclick=()=>overlay.remove();
  overlay.addEventListener('click',e=>{ if(e.target===overlay) overlay.remove(); });
}

const TRADE_CATEGORIES = ['Baked goods','Produce','Handmade','Tools','Furniture','Clothing','Electronics','Vehicles','Services','Other'];
function tradeOfferForm(existing){
  return new Promise(resolve=>{
    const o = existing || {};
    const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
    overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
      <h2 style="margin-top:0">🤝 Trade offer</h2>
      <label class="f">Title<input data-t-title maxlength="80" value="${esc(o.title||'')}"></label>
      <label class="f">Category<select data-t-category>${TRADE_CATEGORIES.map(c=>`<option ${o.category===c?'selected':''}>${c}</option>`).join('')}</select></label>
      <label class="f">Value<input data-t-value data-money type="text" inputmode="decimal" maxlength="20" placeholder="$0.00" value="${esc(o.value||'')}"></label>
      <label class="f">Description<textarea data-t-desc maxlength="600">${esc(o.description||'')}</textarea></label>
      <label class="f">Photos<input data-t-photos type="file" accept="image/*" multiple></label>
      <div class="err" data-t-err></div>
      <button class="btn primary" data-t-save>Save offer</button>
      <button class="btn" data-t-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay); wireMoneyInputs(overlay);
    overlay.querySelector('[data-t-cancel]').onclick=()=>{ overlay.remove(); resolve(null); };
    overlay.querySelector('[data-t-save]').onclick=async e=>{
      const title=overlay.querySelector('[data-t-title]').value.trim();
      if(!title){ overlay.querySelector('[data-t-err]').textContent='Give your trade a title.'; return; }
      busy(e.currentTarget);
      const photos=[...(o.photos||[])];
      const files=overlay.querySelector('[data-t-photos]').files;
      try{
        const {data:{user}} = await supabase.auth.getUser();
        const urls = await Promise.all([...files].map(async file=>{
          const path=`${user.id}/trade-${Date.now()}-${Math.random().toString(36).slice(2,8)}.${file.type==='image/png'?'png':'jpg'}`;
          const {error}=await supabase.storage.from('listing-photos').upload(path,file);
          if(error) throw error;
          return supabase.storage.from('listing-photos').getPublicUrl(path).data.publicUrl;
        }));
        photos.push(...urls);
      }catch(err){ overlay.querySelector('[data-t-err]').textContent=err.message; busy(e.currentTarget,false); return; }
      overlay.remove();
      resolve({title, category:overlay.querySelector('[data-t-category]').value,
        value:(()=>{const n=parseMoney(overlay.querySelector('[data-t-value]').value);return isNaN(n)?'':fmtMoney(n);})(),
        description:overlay.querySelector('[data-t-desc]').value.trim(), photos});
    };
  });
}

export function setDealAmount(deal){
  return new Promise(resolve=>{
    const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
    overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left">
      <h2 style="margin-top:0">Set amount</h2>
      <p class="small muted">${esc(deal.title)}</p>
      <label class="f">Agreed amount<input data-amt data-money type="text" inputmode="decimal" placeholder="$0.00" style="font-size:24px;font-weight:800;color:#16a34a"></label>
      <div class="err" data-err></div>
      <button class="btn primary" data-save>Save amount</button>
      <button class="btn" data-cancel>Cancel</button></div>`;
    document.body.appendChild(overlay); wireMoneyInputs(overlay);
    overlay.querySelector('[data-cancel]').onclick=()=>{ overlay.remove(); resolve(false); };
    overlay.querySelector('[data-save]').onclick=async e=>{
      const amt=parseMoney(overlay.querySelector('[data-amt]').value);
      if(!(amt>0)){ overlay.querySelector('[data-err]').textContent='Enter the agreed amount.'; return; }
      busy(e.currentTarget);
      const {data,error}=await supabase.from('deals').update({amount_cents:Math.round(amt*100)}).eq('id',deal.id).select('id');
      if(error || !data || !data.length){ overlay.querySelector('[data-err]').textContent=error?error.message:'Could not save the amount.'; busy(e.currentTarget,false); return; }
      deal.amount_cents=Math.round(amt*100);
      overlay.remove(); resolve(true);
    };
  });
}

export function choosePayment(title, kind, prefillAmount=null, opts={}){
  return new Promise(resolve=>{
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left">
      <h2 style="margin-top:0">${esc(title)}</h2>
      ${kind==='delivery'
        ? '<label class="f">Seller pickup address<input data-pickup maxlength="200" placeholder="Street, city, ZIP"></label><label class="f">Delivery miles<input data-miles type="text" inputmode="decimal" placeholder="e.g. 6"></label><label class="f">Add a tip (optional)<input data-tip data-money type="text" inputmode="decimal" placeholder="$0.00"></label><div class="small muted" data-delivery-fee>Delivery is $1.00 per mile, paid by the buyer.</div><div data-delivery-total style="color:#16a34a;font-weight:800;font-size:28px;line-height:1.2"></div><input data-amount type="hidden">'
        : `<label class="f">Agreed amount<input data-amount data-money type="text" inputmode="decimal" placeholder="$0.00" value="${prefillAmount>0?fmtMoney(prefillAmount):''}" style="font-size:24px;font-weight:800;color:#16a34a"></label>`}
      <div class="stack" style="gap:6px;margin:10px 0">
        ${opts.guest
          ? '<div class="small muted">Guests pay with cash, Trade, or a payment app. Create a free account in the Me tab to pay by card.</div>'
          : '<label class="row"><input type="radio" name="paymethod" value="card" checked> 💳 Card <span class="small muted">(default — buyer/client covers the card fee, seller gets the full amount)</span></label>'}
        <label class="row"><input type="radio" name="paymethod" value="cash" ${opts.guest?'checked':''}> 💵 Cash</label>
        <label class="row"><input type="radio" name="paymethod" value="barter"> 🤝 Trade</label>
        <label class="row"><input type="radio" name="paymethod" value="other"> Other</label>
        <div data-other-wrap hidden style="margin-left:28px" class="stack">
        ${['cashapp','venmo','zelle'].map(m=>{
          const info=opts.payInfo && opts.payInfo[m];
          const ready=!!(info && info.accepted && info.handle);
          return `<label class="row" style="${ready?'':'opacity:.45'}"><input type="radio" name="payother" value="${m}" ${ready?'':'disabled'}> <span class="pay-brand ${m}" style="border-radius:8px;padding:2px 10px"><span class="pay-glyph">${{cashapp:'$',venmo:'V',zelle:'Z'}[m]}</span>${PAY_LABEL[m]}</span>${ready?` <span class="small muted notranslate">${esc(info.handle)}</span>`:' <span class="small muted">Not set up</span>'}</label>`;
        }).join('')}
        </div>
      </div>
      <div data-trade-wrap hidden><button class="btn" data-offer type="button">🤝 Offer</button> <span class="small muted" data-offer-summary></span></div>
      <div class="small muted" data-fee></div>
      <button class="btn primary" data-go>Send request</button>
      <button class="btn" data-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay); wireMoneyInputs(overlay);
    const amountEl = overlay.querySelector('[data-amount]');
    const feeEl = overlay.querySelector('[data-fee]');
    const selectedMethod = ()=>{
      const picked = overlay.querySelector('input[name=paymethod]:checked')?.value || 'card';
      return picked==='other' ? (overlay.querySelector('input[name=payother]:checked')?.value || 'other') : picked;
    };
    const updateFee = ()=>{
      const amt = parseMoney(amountEl.value);
      const method = selectedMethod();
      overlay.querySelector('[data-other-wrap]').hidden = overlay.querySelector('input[name=paymethod]:checked')?.value!=='other';
      if(method==='card' && amt>0){
        const fee = amt*0.029 + 0.30 + amt*0.02;
        feeEl.textContent = `Card total: $${(amt+fee).toFixed(2)} (includes $${fee.toFixed(2)} card + Tightknit fee). Seller receives $${amt.toFixed(2)}.`;
      } else feeEl.textContent = '';
      overlay.querySelector('[data-trade-wrap]').hidden = method!=='barter';
      // v140: no Open/Copy pay box here. Picking Cash App, Venmo, or
      // Zelle only chooses how they will pay; the pay button shows on
      // the Neighbors card after the other person accepts the request.
    };
    amountEl.addEventListener('input', updateFee); updateFee();
    const milesEl=overlay.querySelector('[data-miles]'), tipEl=overlay.querySelector('[data-tip]');
    const updateDelivery=()=>{
      if(!milesEl) return;
      const miles=parseFloat(milesEl.value)||0, tip=parseMoney(tipEl.value)||0;
      const total=miles*1.00+tip;
      amountEl.value=total>0?fmtMoney(total):'';
      overlay.querySelector('[data-delivery-fee]').textContent=
        `Delivery: ${miles} mi × $1.00 = ${fmtMoney(miles)}${tip?` + ${fmtMoney(tip)} tip`:''}`;
      overlay.querySelector('[data-delivery-total]').textContent = total>0 ? fmtMoney(total) : '';
      updateFee();
    };
    if(milesEl){ milesEl.addEventListener('input',updateDelivery); tipEl.addEventListener('input',updateDelivery); }
    overlay.querySelectorAll('input[name=paymethod],input[name=payother]').forEach(r=>r.addEventListener('change', updateFee));
    let tradeOfferData = null;
    overlay.querySelector('[data-offer]').onclick = async ()=>{
      const offer = await tradeOfferForm(tradeOfferData);
      if(offer){
        tradeOfferData = offer;
        overlay.querySelector('[data-offer-summary]').textContent = offer.title;
        overlay.querySelector('[data-offer]').textContent = '🤝 Edit offer';
      }
    };
    overlay.querySelector('[data-cancel]').addEventListener('click', ()=>{ overlay.remove(); resolve(null); });
    overlay.querySelector('[data-go]').addEventListener('click', ()=>{
      const amt = parseMoney(amountEl.value);
      const method = selectedMethod();
      if(method==='other'){ feeEl.textContent = 'Choose Cash App, Venmo, or Zelle.'; return; }
      if(milesEl && !(parseFloat(milesEl.value)>0)){ feeEl.textContent = 'Enter the delivery miles.'; milesEl.focus(); return; }
      if(method!=='barter' && !(amt>0)){ feeEl.textContent = 'Enter the agreed amount.'; amountEl.focus(); return; }
      if(method==='barter' && !tradeOfferData){ feeEl.textContent = 'Tap Offer and fill in what you are trading.'; return; }
      overlay.remove();
      resolve({
        method,
        amountCents: amt>0 ? Math.round(amt*100) : null,
        tradeOffer: method==='barter' ? JSON.stringify(tradeOfferData) : null,
        pickupAddress: overlay.querySelector('[data-pickup]')?.value.trim() || null
      });
    });
  });
}
