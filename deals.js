import { supabase } from './supabaseClient.js';
import { startCardPayment, startPayoutSetup } from './payments.js';
import { esc } from './auth.js';

// A "deal" is how the app knows something began and finished:
//   requested -> (other person accepts) -> active
//   active -> (either person taps Mark finished) -> awaiting confirmation
//   awaiting -> (the other person confirms) -> completed
// Only then does each person get ONE optional rating prompt for the other,
// in the department they played (seller/buyer, provider/client,
// employer/employee, driver/client). Nobody has to use this — people can
// always just contact each other off Tightknit Exchange and skip it.

export async function createDeal({myId, otherId, myRole, otherRole, kind, title, paymentMethod='card', amountCents=null, tradeOffer=null}){
  const {data, error} = await supabase.from('deals').insert({
    party_a: myId, party_b: otherId, role_a: myRole, role_b: otherRole,
    kind, title, status: 'requested',
    payment_method: paymentMethod, amount_cents: amountCents, trade_offer: tradeOffer
  }).select().single();
  if(error) throw error;
  return data;
}

export function dealButtonHtml(label, attrs){
  return `<button class="btn sm primary" data-deal ${attrs}>${label}</button>`;
}

export function wireDealButtons(root, myId, onDone){
  root.querySelectorAll('[data-deal]').forEach(b=>b.addEventListener('click', async ()=>{
    b.disabled = true;
    try{
      const choice = await choosePayment(b.dataset.title, b.dataset.kind);
      if(!choice){ b.disabled = false; return; }
      await createDeal({
        myId, otherId: b.dataset.other, myRole: b.dataset.myrole,
        otherRole: b.dataset.otherrole, kind: b.dataset.kind, title: b.dataset.title,
        paymentMethod: choice.method, amountCents: choice.amountCents, tradeOffer: choice.tradeOffer
      });
      b.textContent = 'Requested ✓ — see Me tab';
      if(onDone) onDone();
    }catch(err){ b.disabled = false; alert(err.message); }
  }));
}


const DELIVERY_STEPS = {
  card:   ['depart_pickup','arrive_pickup','picked_up','depart_dropoff','arrive_dropoff','complete'],
  cash:   ['depart_buyer','arrive_buyer','got_payment','depart_pickup','arrive_pickup','picked_up','depart_dropoff','arrive_dropoff','complete'],
  barter: ['depart_buyer','arrive_buyer','got_payment','depart_pickup','arrive_pickup','picked_up','depart_dropoff','arrive_dropoff','complete']
};
const STEP_LABEL = {
  depart_pickup:'Depart', arrive_pickup:'Arrive', picked_up:'Picked up',
  depart_dropoff:'Depart', arrive_dropoff:'Arrive', complete:'Complete',
  depart_buyer:'Depart', arrive_buyer:'Arrive', got_payment:'Got payment/trade'
};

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
      <button class="btn primary" data-save>Save rating</button>
      <button class="btn" data-skip>Skip</button>
    </div>`;
    document.body.appendChild(overlay);
    let chosen = 5;
    const els = overlay.querySelectorAll('[data-star]');
    const paint = ()=>els.forEach(el=>el.style.opacity = Number(el.dataset.star)<=chosen?'1':'.25');
    paint();
    els.forEach(el=>el.addEventListener('click', ()=>{ chosen = Number(el.dataset.star); paint(); }));
    overlay.querySelector('[data-skip]').addEventListener('click', ()=>{ overlay.remove(); resolve(false); });
    overlay.querySelector('[data-save]').addEventListener('click', async ()=>{
      const {error} = await supabase.from('ratings').insert({
        rater_id: myId, ratee_id: otherId, role: otherRole, stars: chosen, deal_id: deal.id
      });
      if(error){ overlay.querySelector('[data-err]').textContent = error.message; return; }
      overlay.remove(); resolve(true);
    });
  });
}

export function myDealsHtml(){
  return `<div class="wrap"><div class="card stack">
    <details><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Payments</summary>
      <div class="stack" style="margin-top:10px">
        <button class="btn" id="payoutSetupBtn">💳 Set up / edit card payouts</button>
        <button class="btn" id="payoutRemoveBtn">Remove payout info</button>
      </div>
    </details>
    <details><summary style="font-size:1.25em;font-weight:700;cursor:pointer">My deals</summary><div id="myDeals" class="stack" style="margin-top:10px"><p class="small muted">Loading…</p></div></details>
  </div></div>`;
}

export function dealActionsHtml(d, myId, otherName, rated){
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
      actions = `<span class="pill">Payment first, then confirm finished</span> <button class="btn sm" data-deal-act="cancel" data-id="${d.id}">Cancel deal</button>`;
    else if(d.status==='awaiting_confirmation' && d.finished_by!==myId)
      actions = `<button class="btn sm primary" data-deal-act="confirm" data-id="${d.id}">Confirm finished</button>`;
    else if(d.status==='awaiting_confirmation')
      actions = `<span class="pill">Waiting for ${esc(names[otherId]||'them')} to confirm it's finished</span>`;
    else if(d.status==='completed' && !rated.has(d.id))
      actions = `<button class="btn sm primary" data-deal-act="rate" data-id="${d.id}">Rate ${esc(names[otherId]||'them')}</button> <button class="btn sm" data-deal-act="skip-rate" data-id="${d.id}">Skip</button>`;
    if(d.kind==='delivery' && myRole==='driver' && d.status==='active'){
      if(d.payment_method==='card' && d.amount_cents && !d.paid){
        actions = `<span class="pill">Waiting for card payment</span>`;
      } else {
        const seq = DELIVERY_STEPS[d.payment_method] || DELIVERY_STEPS.card;
        const step = seq.includes(d.delivery_step) ? d.delivery_step : seq[0];
        actions = `<button class="btn sm" data-delivery-map="${d.id}">🗺 Map</button> <button class="btn sm primary" data-delivery-step="${d.id}">${STEP_LABEL[step]||'Next'}</button>`;
      }
    }
    const payerRoles = ['buyer','client','employer'];
    if(d.payment_method==='card' && d.amount_cents && !d.paid && payerRoles.includes(myRole) && ['active','awaiting_confirmation','completed'].includes(d.status)){
      const fee = Math.round(d.amount_cents*0.029)+30+Math.round(d.amount_cents*0.02);
      actions += `${actions?' ':''}<button class="btn sm primary" data-deal-act="pay" data-id="${d.id}">💳 Pay $${((d.amount_cents+fee)/100).toFixed(2)} by card</button>`;
    }
    if(d.trade_offer) actions += `${actions?' ':''}<button class="btn sm" data-deal-act="view-trade" data-id="${d.id}">🤝 View trade</button>`;
    return actions;
}

export async function renderMyDeals(root, myId, onChanged){
  const payoutBtn = root.querySelector('#payoutSetupBtn');
  if(payoutBtn) payoutBtn.onclick = async ()=>{
    payoutBtn.disabled = true;
    try{ await startPayoutSetup(); }
    catch(e){ toast(e.message || 'Payout setup could not start.'); payoutBtn.disabled = false; }
  };
  const removeBtn = root.querySelector('#payoutRemoveBtn');
  if(removeBtn) removeBtn.onclick = async ()=>{
    if(!confirm('Remove your payout info from Tightknit? You will not be able to receive card payments until you set it up again.')) return;
    removeBtn.disabled = true;
    const {error} = await supabase.from('profiles').update({stripe_account_id:null}).eq('id', myId);
    if(error){ toast('Could not remove payout info: ' + error.message); removeBtn.disabled = false; }
    else toast('Payout info removed.');
  };
  const box = root.querySelector('#myDeals');
  if(!box) return;
  const [{data: deals, error}, {data: myRatings}] = await Promise.all([
    supabase.from('deals').select('*').or(`party_a.eq.${myId},party_b.eq.${myId}`).order('created_at',{ascending:false}).limit(50),
    supabase.from('ratings').select('deal_id').eq('rater_id', myId)
  ]);
  if(error){ box.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  const rated = new Set((myRatings||[]).map(r=>r.deal_id));
  if(!deals.filter(d=>['completed','cancelled'].includes(d.status)).length){
    box.innerHTML = `<p class="small muted">No deals yet. Request to buy on a listing, hire a provider from their profile, or start a job — when it's finished and both sides confirm, you'll each get one optional rating prompt. Or just contact each other off the app and skip all this.</p>`;
    return;
  }
  const ids = [...new Set(deals.map(d=>d.party_a===myId?d.party_b:d.party_a))];
  const {data: profs} = await supabase.from('profiles').select('id,display_name').in('id', ids);
  const names = {}; (profs||[]).forEach(p=>names[p.id]=p.display_name);
  box.innerHTML = deals.filter(d=>['completed','cancelled'].includes(d.status)).map(d=>{
    const otherId = d.party_a===myId?d.party_b:d.party_a;
    const myRole = d.party_a===myId?d.role_a:d.role_b;
    const iRequested = d.party_a===myId;
    const actions = d.status==='completed' ? dealActionsHtml(d,myId,names[otherId],rated) : '';
    return `<div class="card stack" style="gap:4px">
      <div class="row between"><b>${esc(d.title)}</b><span class="pill">${esc(d.status.replace(/_/g,' '))}</span></div>
      <div class="small muted">With ${esc(names[otherId]||'a neighbor')} · you are the ${roleName(myRole).toLowerCase()}${d.payment_method?` · pay by ${esc(d.payment_method==='barter'?'trade':d.payment_method)}`:''}${d.amount_cents?` · $${(d.amount_cents/100).toFixed(2)}`:''}${d.paid?' · PAID ✓':''}</div>
      ${actions?`<div class="row" style="gap:6px;flex-wrap:wrap">${actions}</div>`:''}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-deal-act]').forEach(b=>b.addEventListener('click', async ()=>{
    const deal = deals.find(d=>d.id===b.dataset.id);
    const act = b.dataset.dealAct;
    b.disabled = true;
    try{
      if(act==='delivery-step' || act==='delivery-map'){ return; }
      else if(act==='view-trade'){
        const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
        overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left">
          <h2 style="margin-top:0">🤝 Trade offer</h2>
          <p class="small muted">${esc(deal.title)} · with ${esc(names[deal.party_a===myId?deal.party_b:deal.party_a]||'a neighbor')}</p>
          <p>${esc(deal.trade_offer)}</p>
          <button class="btn primary" data-close>Close</button></div>`;
        document.body.appendChild(overlay);
        overlay.querySelector('[data-close]').onclick=()=>overlay.remove();
        overlay.addEventListener('click',e=>{ if(e.target===overlay) overlay.remove(); });
        b.disabled=false; return;
      }
      else if(act==='pay'){ await startCardPayment(deal.id); return; }
      else if(act==='accept'){
        if(deal.kind==='delivery'){
          const {data:claimed} = await supabase.rpc('claim_delivery',{p_deal:deal.id});
          if(!claimed) alert('Another driver already took this delivery.');
        } else {
          await supabase.from('deals').update({status:'active'}).eq('id', deal.id);
        }
      }
      else if(act==='decline' || act==='cancel') await supabase.from('deals').update({status:'cancelled'}).eq('id', deal.id);
      else if(act==='finish') await supabase.from('deals').update({status:'awaiting_confirmation', finished_by:myId}).eq('id', deal.id);
      else if(act==='confirm'){
        await supabase.from('deals').update({status:'completed'}).eq('id', deal.id);
        deal.status = 'completed';
        await promptRating(deal, myId);
      }
      else if(act==='rate') await promptRating(deal, myId);
      else if(act==='skip-rate'){
        // Record a skip by hiding locally; rating stays available via Rate until used.
        b.closest('.card').querySelector('[data-deal-act=rate]').remove(); b.remove(); return;
      }
      await renderMyDeals(root, myId, onChanged);
      if(onChanged) onChanged();
    }catch(err){ alert(err.message); b.disabled = false; }
  }));
  wireDeliveryButtons(box, deals, root, myId, onChanged);
}

// Payment choice: card is the default. Buyer/client covers the card fee
// (2.9% + 30c) so the seller/provider receives the full agreed amount.
function wireDeliveryButtons(box, deals, root, myId, onChanged){
  box.querySelectorAll('[data-delivery-step]').forEach(btn=>btn.onclick=async e=>{
    e.stopPropagation();
    const deal=deals.find(d=>d.id===btn.dataset.deliveryStep);
    const seq=DELIVERY_STEPS[deal.payment_method]||DELIVERY_STEPS.card;
    if(deal.payment_method==='card' && deal.amount_cents && !deal.paid){ alert('Waiting for card payment first.'); return; }
    const idx=Math.max(0, seq.indexOf(deal.delivery_step||seq[0]));
    btn.disabled=true;
    if(idx>=seq.length-1){
      await supabase.from('deals').update({status:'awaiting_confirmation',finished_by:myId,delivery_step:'done'}).eq('id',deal.id);
    } else {
      await supabase.from('deals').update({delivery_step:seq[idx+1]}).eq('id',deal.id);
    }
    if(root) await renderMyDeals(root,myId,onChanged); else if(onChanged) await onChanged();
  });
  box.querySelectorAll('[data-delivery-map]').forEach(btn=>btn.onclick=async e=>{
    e.stopPropagation();
    const {data} = await supabase.rpc('get_delivery_address',{p_deal:btn.dataset.deliveryMap});
    if(data) window.open('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(data),'_blank');
    else alert('No precise address on file for this delivery.');
  });
}
export function wireDealActions(container, deals, myId, names, rerender){
  container.querySelectorAll('[data-deal-act]').forEach(b=>b.addEventListener('click', async e=>{
    e.stopPropagation();
    const deal = deals.find(d=>d.id===b.dataset.id);
    const act = b.dataset.dealAct;
    b.disabled = true;
    try{
      if(act==='view-trade'){ showTradeOffer(deal, names[deal.party_a===myId?deal.party_b:deal.party_a]); b.disabled=false; return; }
      else if(act==='pay'){ await startCardPayment(deal.id); return; }
      else if(act==='accept'){
        if(deal.kind==='delivery'){
          const {data:claimed} = await supabase.rpc('claim_delivery',{p_deal:deal.id});
          if(!claimed) alert('Another driver already took this delivery.');
        } else {
          await supabase.from('deals').update({status:'active'}).eq('id', deal.id);
        }
      }
      else if(act==='decline' || act==='cancel') await supabase.from('deals').update({status:'cancelled'}).eq('id', deal.id);
      else if(act==='finish') await supabase.from('deals').update({status:'awaiting_confirmation', finished_by:myId}).eq('id', deal.id);
      else if(act==='confirm'){
        await supabase.from('deals').update({status:'completed'}).eq('id', deal.id);
        deal.status='completed'; await promptRating(deal, myId);
      }
      else if(act==='rate') await promptRating(deal, myId);
      else if(act==='skip-rate'){ b.closest('[data-deal-prompt]')?.remove(); return; }
      if(rerender) await rerender();
    }catch(err){ alert(err.message); b.disabled=false; }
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
  document.body.appendChild(overlay);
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
      <label class="f">Value<input data-t-value maxlength="40" placeholder="$20, negotiable..." value="${esc(o.value||'')}"></label>
      <label class="f">Description<textarea data-t-desc maxlength="600">${esc(o.description||'')}</textarea></label>
      <label class="f">Photos<input data-t-photos type="file" accept="image/*" multiple></label>
      <div class="err" data-t-err></div>
      <button class="btn primary" data-t-save>Save offer</button>
      <button class="btn" data-t-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-t-cancel]').onclick=()=>{ overlay.remove(); resolve(null); };
    overlay.querySelector('[data-t-save]').onclick=async e=>{
      const title=overlay.querySelector('[data-t-title]').value.trim();
      if(!title){ overlay.querySelector('[data-t-err]').textContent='Give your trade a title.'; return; }
      e.target.disabled=true; e.target.textContent='Saving…';
      const photos=[...(o.photos||[])];
      const files=overlay.querySelector('[data-t-photos]').files;
      try{
        const {data:{user}} = await supabase.auth.getUser();
        for(const file of files){
          const path=`${user.id}/trade-${Date.now()}-${Math.random().toString(36).slice(2,8)}.${file.type==='image/png'?'png':'jpg'}`;
          const {error}=await supabase.storage.from('listing-photos').upload(path,file);
          if(error) throw error;
          photos.push(supabase.storage.from('listing-photos').getPublicUrl(path).data.publicUrl);
        }
      }catch(err){ overlay.querySelector('[data-t-err]').textContent=err.message; e.target.disabled=false; e.target.textContent='Save offer'; return; }
      overlay.remove();
      resolve({title, category:overlay.querySelector('[data-t-category]').value,
        value:overlay.querySelector('[data-t-value]').value.trim(),
        description:overlay.querySelector('[data-t-desc]').value.trim(), photos});
    };
  });
}

export function choosePayment(title, kind){
  return new Promise(resolve=>{
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left">
      <h2 style="margin-top:0">${esc(title)}</h2>
      ${kind==='delivery'
        ? '<label class="f">Delivery miles<input data-miles type="number" min="0" step="0.1" placeholder="e.g. 6"></label><label class="f">Add a tip ($, optional)<input data-tip type="number" min="0" step="0.01" placeholder="0"></label><div class="small muted" data-delivery-fee>Delivery is $1.00 per mile, paid by the buyer.</div><input data-amount type="hidden">'
        : '<label class="f">Agreed amount ($)<input data-amount type="number" min="0" step="0.01" placeholder="e.g. 50"></label>'}
      <div class="stack" style="gap:6px;margin:10px 0">
        <label class="row"><input type="radio" name="paymethod" value="card" checked> 💳 Card <span class="small muted">(default — buyer/client covers the card fee, seller gets the full amount)</span></label>
        <label class="row"><input type="radio" name="paymethod" value="cash"> 💵 Cash</label>
        <label class="row"><input type="radio" name="paymethod" value="barter"> 🤝 Trade</label>
      </div>
      <div data-trade-wrap hidden><button class="btn" data-offer type="button">🤝 Offer</button> <span class="small muted" data-offer-summary></span></div>
      <div class="small muted" data-fee></div>
      <button class="btn primary" data-go>Send request</button>
      <button class="btn" data-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay);
    const amountEl = overlay.querySelector('[data-amount]');
    const feeEl = overlay.querySelector('[data-fee]');
    const updateFee = ()=>{
      const amt = parseFloat(amountEl.value);
      const method = overlay.querySelector('input[name=paymethod]:checked').value;
      if(method==='card' && amt>0){
        const fee = amt*0.029 + 0.30 + amt*0.02;
        feeEl.textContent = `Card total: $${(amt+fee).toFixed(2)} (includes $${fee.toFixed(2)} card + Tightknit fee). Seller receives $${amt.toFixed(2)}.`;
      } else feeEl.textContent = '';
      overlay.querySelector('[data-trade-wrap]').hidden = method!=='barter';
    };
    amountEl.addEventListener('input', updateFee);
    const milesEl=overlay.querySelector('[data-miles]'), tipEl=overlay.querySelector('[data-tip]');
    const updateDelivery=()=>{
      if(!milesEl) return;
      const miles=parseFloat(milesEl.value)||0, tip=parseFloat(tipEl.value)||0;
      const total=miles*1.00+tip;
      amountEl.value=total>0?total.toFixed(2):'';
      overlay.querySelector('[data-delivery-fee]').textContent=
        `Delivery: ${miles} mi × $1.00 = $${miles.toFixed(2)}${tip?` + $${tip.toFixed(2)} tip`:''} · Total $${total.toFixed(2)}`;
      updateFee();
    };
    if(milesEl){ milesEl.addEventListener('input',updateDelivery); tipEl.addEventListener('input',updateDelivery); }
    overlay.querySelectorAll('input[name=paymethod]').forEach(r=>r.addEventListener('change', updateFee));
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
      const amt = parseFloat(amountEl.value);
      const method = overlay.querySelector('input[name=paymethod]:checked')?.value || 'card';
      if(milesEl && !(parseFloat(milesEl.value)>0)){ feeEl.textContent = 'Enter the delivery miles.'; milesEl.focus(); return; }
      if(method==='card' && !(amt>0)){ feeEl.textContent = 'Enter the agreed amount for card payment.'; amountEl.focus(); return; }
      if(method==='barter' && !tradeOfferData){ feeEl.textContent = 'Tap Offer and fill in what you are trading.'; return; }
      overlay.remove();
      resolve({
        method,
        amountCents: amt>0 ? Math.round(amt*100) : null,
        tradeOffer: method==='barter' ? JSON.stringify(tradeOfferData) : null
      });
    });
  });
}
