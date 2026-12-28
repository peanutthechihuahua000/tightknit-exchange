import { supabase } from './supabaseClient.js';
import { esc, busy, dotsHtml, guestBadgeHtml } from './auth.js';
import { getContacts } from './contacts.js';
import { wireDealButtons, choosePayment, createDeal, fmtMoney, fetchPayInfo } from './deals.js';

export function professionsHtml(professions){
  return (professions||[]).map(p=>`
    <details style="margin-top:6px"><summary style="cursor:pointer"><b>🛠 ${esc(p.profession)}</b></summary>
      ${(p.credentials||[]).length?`<details style="margin:4px 0 4px 14px"><summary style="cursor:pointer" class="small">Licenses / certifications</summary><div class="small" style="margin-left:14px">${p.credentials.map(c=>esc(c.name||c)).join('<br>')}</div></details>`:''}
      ${(p.services||[]).length?`<details style="margin:4px 0 4px 14px"><summary style="cursor:pointer" class="small">Services</summary><div class="stack" style="margin:6px 0 0 14px;gap:6px">${p.services.map(sv=>`<div class="small"><b>${esc(sv.name)}</b> · ${sv.price!=null?`<span style="color:#16a34a;font-weight:700">${fmtMoney(sv.price)}${sv.price_max!=null?'–'+fmtMoney(sv.price_max):''}</span>`:'-'}${sv.negotiable?' · Negotiable':''}${sv.cash?' · Cash ok':''}${sv.barter?' · Trade ok':''}${sv.description?`<br><span class="muted">${esc(sv.description)}</span>`:''}</div>`).join('')}</div></details>`:''}
    </details>`).join('');
}


// Ratings are per role: the same person can be a 5-star buyer and a
// 3-star driver. A role only appears once someone has rated them in it;
// before that they show the starting 5 stars with (0).
export const RATING_ROLES = [
  ['provider','Provider'],['client','Client'],['buyer','Buyer'],
  ['seller','Seller'],['driver','Driver'],
  ['employer','Employer'],['employee','Employee']
];
const roleLabel = r => (RATING_ROLES.find(x=>x[0]===r)||[r,r])[1];

export function starsHtml(avg, count){
  const a = count ? Number(avg) : 5;
  const full = Math.round(a);
  return `<span style="color:#f5b301;letter-spacing:1px">${'★'.repeat(full)}${'☆'.repeat(5-full)}</span> ${a.toFixed(1)} <span class="muted">(${count||0})</span>`;
}

export async function fetchRatings(profileId){
  const {data, error} = await supabase.from('ratings')
    .select('role,stars').eq('ratee_id', profileId);
  const byRole = {};
  if(!error && data){
    for(const r of data){
      byRole[r.role] = byRole[r.role] || {sum:0,count:0};
      byRole[r.role].sum += r.stars; byRole[r.role].count += 1;
    }
  }
  return byRole;
}

export function ratingsSummaryHtml(byRole){
  // Overall starts at 5 stars for everybody. Each department (role) only
  // appears once somebody has actually rated them in it — rating is
  // always optional, so an unrated department simply doesn't show.
  let total = 0, count = 0;
  for(const r of Object.keys(byRole)){ total += byRole[r].sum; count += byRole[r].count; }
  const overall = `Overall ${starsHtml(count ? total/count : 5, count)}`;
  // Only overall shows at first; tapping it drops down every department.
  // Unrated departments show a dash.
  return `<details class="ratings-drop">
    <summary style="cursor:pointer;list-style:none">${overall} <span class="small muted">▾</span></summary>
    ${RATING_ROLES.map(([r])=>{
      const s = byRole[r];
      return `<div class="small" style="margin-left:14px">${roleLabel(r)} ${s ? starsHtml(s.sum/s.count, s.count) : '<span class="muted">-</span>'}</div>`;
    }).join('')}
  </details>`;
}

// Full neighbor profile sheet: contact (when the database releases it),
// services, per-role ratings, public activity, and rate-them controls.

function servicePicker(n, services){
  return new Promise(resolve=>{
    const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
    overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
      <h2 style="margin-top:0">Request service</h2>
      <div class="stack" style="gap:6px">
        ${services.length?services.map((sv,i)=>`<label style="display:flex;gap:8px;align-items:flex-start;flex-wrap:nowrap"><input type="checkbox" data-svc="${i}" style="flex:none;margin-top:3px"><span style="flex:1;min-width:0"><b>${esc(sv.name)}</b> <span class="small muted">${esc(sv.profession)} · ${sv.price!=null?`<span style="color:#16a34a;font-weight:700">${fmtMoney(sv.price)}${sv.price_max!=null?'–'+fmtMoney(sv.price_max):''}</span>`:'-'}</span></span></label>`).join('')
        :'<p class="small muted">No services listed yet — write in what you need below.</p>'}
      </div>
      <label class="f" style="margin-top:10px">Anything else?<textarea data-svc-writein maxlength="300" placeholder="Write in what you need"></textarea></label>
      <div class="err" data-svc-err></div>
      <button class="btn primary" data-svc-continue>Continue</button>
      <button class="btn" data-svc-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-svc-cancel]').onclick=()=>{ overlay.remove(); resolve(null); };
    overlay.querySelector('[data-svc-continue]').onclick=()=>{
      const picked=[...overlay.querySelectorAll('[data-svc]:checked')].map(c=>services[Number(c.dataset.svc)].name);
      const writein=overlay.querySelector('[data-svc-writein]').value.trim();
      if(writein) picked.push(writein);
      if(!picked.length){ overlay.querySelector('[data-svc-err]').textContent='Check a service or write in what you need.'; return; }
      overlay.remove(); resolve(picked);
    };
  });
}

export async function openNeighborProfile(n, myId, viewerIsGuest=false){
  const overlay = document.createElement('div');
  overlay.className = 'ad-gate-overlay';
  const place = [n.neighborhood, n.city, n.state].filter(Boolean).join(', ');
  const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
  overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
    <div class="row" style="gap:10px;align-items:center">
      ${n.avatar_url?`<img src="${esc(n.avatar_url)}" style="width:56px;height:56px;border-radius:50%;object-fit:cover">`:''}
      <div>${n.is_sample?'<div style="font-weight:800;color:#b45309">[SAMPLE]</div>':''}<h2 style="margin:0" class="notranslate">${esc(n.display_name)} ${n.is_guest?guestBadgeHtml:''}</h2>
      ${place?`<div class="small muted">${esc(place)}</div>`:''}</div>
      <button class="btn sm" data-close style="margin-left:auto">✕</button>
    </div>
    ${professionsHtml(n.professions)}
    ${n.delivery_driver?'<div>🚗 Delivers for neighbors</div>':''}
    ${n.about?`<p class="small">${esc(n.about)}</p>`:''}
    <details style="margin-top:8px"><summary style="cursor:pointer"><b>Contact</b></summary><div data-contact class="small" style="margin-top:6px">${dotsHtml}</div></details>
    <h3 style="margin:10px 0 4px">Ratings</h3>
    <div data-ratings class="stack" style="gap:2px">${dotsHtml}</div>
    <h3 style="margin:10px 0 4px">Public activity</h3>
    <div data-activity class="stack" style="gap:4px">${dotsHtml}</div>
    ${n.id!==myId && !n.is_sample?`<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">
      ${(n.professions||[]).length?`<button class="btn sm primary" data-service-request>Request service</button>`:''}
      ${n.delivery_driver?`<button class="btn sm primary" data-deal data-other="${n.id}" data-myrole="client" data-otherrole="driver" data-kind="delivery" data-title="Delivery by ${esc(n.display_name)}">Request delivery</button>`:''}
    </div>`:''}
  </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-close]').addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
  const svcBtn = overlay.querySelector('[data-service-request]');
  if(svcBtn) svcBtn.onclick = async ()=>{
    const services = (n.professions||[]).flatMap(p=>(p.services||[]).map(sv=>({profession:p.profession,...sv})));
    const picked = await servicePicker(n, services);
    if(!picked) return;
    const prefill = services.filter(sv=>picked.includes(sv.name)).reduce((sum,sv)=>sum+(Number(sv.price)||0),0);
    const payInfo = await fetchPayInfo(n.id);
    const choice = await choosePayment(`Service from ${n.display_name}`, 'service', prefill>0?prefill:null, {guest:viewerIsGuest, payInfo});
    if(!choice) return;
    busy(svcBtn);
    try{
      await createDeal({myId, otherId:n.id, myRole:'client', otherRole:'provider', kind:'service',
        title:`Service from ${n.display_name}: ${picked.join(', ')}`,
        paymentMethod:choice.method, amountCents:choice.amountCents, tradeOffer:choice.tradeOffer});
      delete svcBtn.dataset.busy; delete svcBtn.dataset.label; svcBtn.removeAttribute('aria-busy'); svcBtn.textContent='Requested ✓ — see neighbors list'; svcBtn.disabled=true;
    }catch(err){ busy(svcBtn,false); alert(err.message); }
  };

  const [contacts, byRole, listings, posts, jobs, myReqRes] = n.is_sample ? [{},{},{data:[]},{data:[]},{data:[]},{data:null}] : await Promise.all([
    getContacts([n.id]),
    fetchRatings(n.id),
    supabase.from('listings').select('title,price,sold,created_at').eq('owner_id', n.id).order('created_at',{ascending:false}).limit(5),
    supabase.from('posts').select('body,created_at').eq('author_id', n.id).order('created_at',{ascending:false}).limit(5),
    supabase.from('jobs').select('title,created_at').eq('owner_id', n.id).order('created_at',{ascending:false}).limit(5),
    supabase.from('contact_requests').select('status,shared,shared_at').eq('requester_id', myId).eq('target_id', n.id).maybeSingle()
  ]);
  const c = contacts[n.id];
  const contactEl = overlay.querySelector('[data-contact]');
  const myReq = myReqRes.data;
  const expired = myReq && myReq.shared_at && (Date.now()-new Date(myReq.shared_at).getTime() > 5*60*60*1000);
  const shared = myReq && myReq.status==='accepted' && !expired ? (myReq.shared||{}) : {};
  if(shared.address && !/[A-Za-z0-9]/.test(shared.address)) shared.address=null;
  // Guests get no contact info outside a deal, even if the member
  // unchecked Hide contact info for account holders.
  const phone = viewerIsGuest ? shared.phone : ((c&&c.phone) || shared.phone);
  const email = viewerIsGuest ? shared.contact_email : ((c&&c.contact_email) || shared.contact_email);
  if(phone || email || shared.address){
    contactEl.innerHTML = `${phone?`📞 <a href="tel:${esc(phone)}">${esc(phone)}</a><br>`:''}${email?`✉️ <a href="mailto:${esc(email)}">${esc(email)}</a><br>`:''}${shared.address?`📍 ${esc(shared.address)}`:''}`;
  } else if(myReq && myReq.status==='pending'){
    contactEl.innerHTML = '<span class="muted">Contact request sent — Pending</span>';
  } else {
    // Guests cannot Ask for contact info - contact happens through a
    // deal (the other person can still Ask a guest, so a cash/Trade
    // deal can be coordinated).
    contactEl.innerHTML = `<div class="row between" style="gap:8px"><span class="muted">${expired?'Shared contact info expired.':myReq&&myReq.status==='declined'?'They declined to share contact info.':viewerIsGuest?'Contact info is shared through a deal.':'No contact info on file yet'}</span>${(n.id!==myId && !viewerIsGuest)?'<button class="btn sm primary" data-ask-contact>Ask</button>':''}</div>`;
    const askBtn = contactEl.querySelector('[data-ask-contact]');
    if(askBtn) askBtn.onclick = async ()=>{
      busy(askBtn);
      const {error} = await supabase.from('contact_requests')
        .upsert({requester_id:myId, target_id:n.id, status:'pending', shared:null},
                {onConflict:'requester_id,target_id'});
      contactEl.innerHTML = error
        ? `<span class="err">${esc(error.message)}</span>`
        : '<span class="muted">Contact request sent — Pending</span>';
    };
  }
  overlay.querySelector('[data-ratings]').innerHTML = ratingsSummaryHtml(byRole);
  const act = [];
  (listings.data||[]).forEach(l=>act.push(`🛍 Selling: ${esc(l.title)} — ${esc(l.price)}${l.sold?' (sold)':''}`));
  (jobs.data||[]).forEach(j=>act.push(`💼 Job posted: ${esc(j.title)}`));
  (posts.data||[]).forEach(p=>act.push(`💬 ${esc(p.body.slice(0,90))}`));
  overlay.querySelector('[data-activity]').innerHTML = act.length
    ? act.map(a=>`<div class="small">${a}</div>`).join('')
    : '<div class="small muted">Nothing public yet.</div>';

  wireDealButtons(overlay, myId, null, viewerIsGuest);
}
