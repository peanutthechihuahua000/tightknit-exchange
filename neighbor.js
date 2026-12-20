import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { getContacts } from './contacts.js';

// Ratings are per role: the same person can be a 5-star buyer and a
// 3-star driver. A role only appears once someone has rated them in it;
// before that they show the starting 5 stars with (0).
export const RATING_ROLES = [
  ['buyer','Buyer'],['seller','Seller'],['driver','Driver'],
  ['service','Service provider'],['customer','Customer'],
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
  const overall = `<div class="row between"><b>Overall</b><span>${starsHtml(count ? total/count : 5, count)}</span></div>`;
  const roles = RATING_ROLES.map(([r])=>r).filter(r=>byRole[r]);
  return overall + roles.map(r=>{
    const s = byRole[r];
    return `<div class="row between"><span>${roleLabel(r)}</span><span>${starsHtml(s.sum/s.count, s.count)}</span></div>`;
  }).join('');
}

// Full neighbor profile sheet: contact (when the database releases it),
// services, per-role ratings, public activity, and rate-them controls.
export async function openNeighborProfile(n, myId){
  const overlay = document.createElement('div');
  overlay.className = 'ad-gate-overlay';
  const place = [n.neighborhood, n.city, n.state].filter(Boolean).join(', ');
  const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
  overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
    <div class="row" style="gap:10px;align-items:center">
      ${n.avatar_url?`<img src="${esc(n.avatar_url)}" style="width:56px;height:56px;border-radius:50%;object-fit:cover">`:''}
      <div><h2 style="margin:0">${esc(n.display_name)}</h2>
      ${place?`<div class="small muted">${esc(place)}</div>`:''}</div>
      <button class="btn sm" data-close style="margin-left:auto">✕</button>
    </div>
    ${profLine?`<div>🛠 ${profLine}${n.price_from!=null?` · starting at $${esc(String(n.price_from))}`:''}</div>`:''}
    ${n.delivery_driver?'<div>🚗 Delivers for neighbors</div>':''}
    ${n.about?`<p class="small">${esc(n.about)}</p>`:''}
    <div data-contact class="small muted">Loading contact…</div>
    <h3 style="margin:10px 0 4px">Ratings</h3>
    <div data-ratings class="stack" style="gap:2px">Loading…</div>
    <h3 style="margin:10px 0 4px">Public activity</h3>
    <div data-activity class="stack" style="gap:4px">Loading…</div>
    ${n.id!==myId?`<h3 style="margin:12px 0 4px">Rate ${esc(n.display_name)}</h3>
    <p class="small muted">After buying, selling, a delivery, a service, or a job together. Rating is optional. One rating per department — you can update it anytime.</p>
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <select data-role>${RATING_ROLES.map(([v,l])=>`<option value="${v}">As a ${l.toLowerCase()}</option>`).join('')}</select>
      <span data-stars style="font-size:26px;color:#f5b301;cursor:pointer">${[1,2,3,4,5].map(i=>`<span data-star="${i}">★</span>`).join('')}</span>
    </div>
    <div class="err" data-rate-err></div>
    <button class="btn primary" data-rate>Save rating</button>`:''}
  </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-close]').addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });

  const [contacts, byRole, listings, posts, jobs] = await Promise.all([
    getContacts([n.id]),
    fetchRatings(n.id),
    supabase.from('listings').select('title,price,sold,created_at').eq('owner_id', n.id).order('created_at',{ascending:false}).limit(5),
    supabase.from('posts').select('body,created_at').eq('author_id', n.id).order('created_at',{ascending:false}).limit(5),
    supabase.from('jobs').select('title,created_at').eq('owner_id', n.id).order('created_at',{ascending:false}).limit(5)
  ]);
  const c = contacts[n.id];
  overlay.querySelector('[data-contact]').innerHTML = c && (c.phone||c.contact_email)
    ? `${c.phone?`📞 <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a> `:''}${c.contact_email?`✉️ <a href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a>`:''}`
    : 'Contact info shows when they have a listing up or you connect through a job.';
  overlay.querySelector('[data-ratings]').innerHTML = ratingsSummaryHtml(byRole);
  const act = [];
  (listings.data||[]).forEach(l=>act.push(`🛍 Selling: ${esc(l.title)} — ${esc(l.price)}${l.sold?' (sold)':''}`));
  (jobs.data||[]).forEach(j=>act.push(`💼 Job posted: ${esc(j.title)}`));
  (posts.data||[]).forEach(p=>act.push(`💬 ${esc(p.body.slice(0,90))}`));
  overlay.querySelector('[data-activity]').innerHTML = act.length
    ? act.map(a=>`<div class="small">${a}</div>`).join('')
    : '<div class="small muted">Nothing public yet.</div>';

  if(n.id!==myId){
    let chosen = 5;
    const starEls = overlay.querySelectorAll('[data-star]');
    const paint = ()=>starEls.forEach(el=>el.style.opacity = Number(el.dataset.star)<=chosen ? '1' : '.25');
    paint();
    starEls.forEach(el=>el.addEventListener('click', ()=>{ chosen = Number(el.dataset.star); paint(); }));
    overlay.querySelector('[data-rate]').addEventListener('click', async ()=>{
      const role = overlay.querySelector('[data-role]').value;
      const {error} = await supabase.from('ratings')
        .upsert({rater_id:myId, ratee_id:n.id, role, stars:chosen}, {onConflict:'rater_id,ratee_id,role'});
      const errBox = overlay.querySelector('[data-rate-err]');
      if(error){ errBox.textContent = error.message; return; }
      errBox.style.color = 'var(--green, green)';
      errBox.textContent = 'Rating saved. Thank you!';
      overlay.querySelector('[data-ratings]').innerHTML = ratingsSummaryHtml(await fetchRatings(n.id));
    });
  }
}
