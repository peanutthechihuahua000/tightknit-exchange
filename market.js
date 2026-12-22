import { supabase } from './supabaseClient.js';
import { esc, busy, loadingHtml, guestBadgeHtml, wireGuestBlocks } from './auth.js';
import { checkFields } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { getContacts } from './contacts.js';
import { showAdGate } from './ads.js';
import { wireDealButtons, wireMoneyInputs, parseMoney, fmtMoney } from './deals.js';

const FREE_PHOTOS = 5;
const MAX_PHOTOS = 10;

export const CATEGORIES = ['Furniture','Clothing','Tools','Produce','Baked goods','Electronics','Household','Other'];

export function marketViewHtml(isGuest=false){
  return `<div class="wrap">
    <div class="row between"><h1>Marketplace</h1><button class="btn primary" ${isGuest?'data-guest-block="sell on the Marketplace"':'data-act="new-listing"'}>+ New listing</button></div>
    <div class="row" style="gap:6px;margin:8px 0"><input id="marketSearch" placeholder="Search" style="flex:1"><select id="marketCategory"><option value="">All</option>${CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></div>
    <div id="listingResults" class="stack"></div>
  </div>`;
}

export async function renderListings(root, myId, canModerate=false, isGuest=false){
  const el = root.querySelector('#listingResults');
  el.innerHTML = loadingHtml;
  const {data, error} = await supabase.from('listings').select('*, profiles!listings_owner_id_fkey(display_name)').order('created_at',{ascending:false});
  if(error){ el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ el.innerHTML = '<div class="card muted">No listings yet. Be the first to post one!</div>'; return; }
  const now = new Date();
  const visible = data.filter(l => {
    const expires = l.expires_at ? new Date(l.expires_at)
      : new Date(new Date(l.created_at).getTime() + 14*86400000);
    l._expires = expires;
    l._expired = expires <= now;
    l._highlighted = l.highlighted_until && new Date(l.highlighted_until) > now;
    return !l._expired || l.owner_id === myId;
  }).sort((a,b) =>
    (b._highlighted - a._highlighted) ||
    (a._expired - b._expired) ||
    (new Date(b.created_at) - new Date(a.created_at)));
  if(!visible.length){ el.innerHTML = '<div class="card muted">No listings right now. Be the first to post one!</div>'; return; }
  const contacts = await getContacts(visible.map(l=>l.owner_id));
  // Guest badge on sellers (tolerant: column arrives with v118 SQL).
  const guestOwners = new Set();
  {
    const gr = await supabase.from('profiles').select('id,is_guest')
      .in('id', [...new Set(visible.map(l=>l.owner_id))]);
    if(!gr.error) (gr.data||[]).forEach(p=>{ if(p.is_guest) guestOwners.add(p.id); });
  }
  el.innerHTML = visible.map(l=>{
    const seller = { ...(l.profiles || {}), ...(contacts[l.owner_id] || {}) };
    const photos = (l.photos||[]);
    const daysLeft = Math.max(0, Math.ceil((l._expires - now) / 86400000));
    return `<div data-filter-card data-category="${esc(l.category)}" data-search="${esc((l.title+' '+l.category+' '+(l.description||'')+' '+(seller.display_name||'')).toLowerCase())}" class="card stack ${l._highlighted && !l._expired ? 'listing-highlighted' : ''}">
      <div class="row between"><b>${l._highlighted && !l._expired ? '⭐ ' : ''}${esc(l.title)}</b>${l._expired?'<span class="pill alert">Expired</span>':l.sold?'<span class="pill">Sold</span>':'<span class="pill green">Available</span>'}</div>
      <div style="color:#16a34a;font-weight:800;font-size:28px;line-height:1.2">${esc(l.price)}</div>
      <div class="small muted">${esc(l.category)} · listed by <span class="notranslate">${esc(seller.display_name||'a neighbor')}</span> ${guestOwners.has(l.owner_id)?guestBadgeHtml:''}</div>
      ${photos.length?`<div class="photo-grid">${photos.map(p=>`<img src="${esc(p)}">`).join('')}</div>`:''}
      ${l.video_url?`<video class="listing-video" src="${esc(l.video_url)}" controls playsinline preload="metadata"></video>`:''}
      <p>${esc(l.description||'')}</p>
      <div class="small muted">${l._expired ? 'This listing has come down. Watch a short ad to put it back up for 2 more weeks.' : `Listed for ${daysLeft} more day${daysLeft===1?'':'s'}${l._highlighted ? ' · ⭐ highlighted' : ''}`}</div>
      <div class="small muted">${[l.allow_barter?'Open to trade':'',l.allow_cash?'Cash ok':'',l.accept_cashapp?'Cash App ok':'',l.accept_venmo?'Venmo ok':'',l.accept_zelle?'Zelle ok':'',l.allow_delivery?'Delivery possible':''].filter(Boolean).join(' · ')}</div>
      ${l.owner_id===myId?`<div class="row">
          <button class="btn sm" data-act="toggle-sold" data-id="${l.id}" data-sold="${l.sold}">${l.sold?'Mark available':'Mark sold'}</button>
          ${!l._highlighted && !l._expired ? `<button class="btn sm" data-act="highlight-listing" data-id="${l.id}">⭐ Highlight 24h (watch ad)</button>` : ''}
          <button class="btn sm" data-act="extend-listing" data-id="${l.id}" data-expires="${l._expires.toISOString()}">📺 Extend 2 weeks (watch ad)</button>
          <button class="btn sm danger" data-act="delete-listing" data-id="${l.id}">Delete</button>
        </div>`
        :`${isGuest?'<div class="small muted">Request to buy to connect with the seller.</div>':`<div class="small">Contact <span class="notranslate">${esc(seller.display_name||'the seller')}</span>: ${esc(seller.phone||'no phone')} · ${esc(seller.contact_email||'no email')}</div>`}
          <div class="row">${!l.sold?`<button class="btn sm primary" data-deal data-other="${l.owner_id}" data-myrole="buyer" data-otherrole="seller" data-kind="sale" data-amount="${(String(l.price).match(/[0-9]+(\.[0-9]{1,2})?/)||[''])[0]}" data-accept-cashapp="${l.accept_cashapp?'1':'0'}" data-accept-venmo="${l.accept_venmo?'1':'0'}" data-accept-zelle="${l.accept_zelle?'1':'0'}" data-title="Buy: ${esc(l.title)}">Request to buy</button>`:''}${reportButtonHtml('listing', l.id)}${canModerate?`<button class="btn sm danger" data-act="delete-listing" data-id="${l.id}">Remove (admin)</button>`:''}</div>`}
    </div>`;
  }).join('');
  const applyFilter=()=>{
    const q=(root.querySelector('#marketSearch')?.value||'').toLowerCase().trim();
    const cat=root.querySelector('#marketCategory')?.value||'';
    el.querySelectorAll('[data-filter-card]').forEach(c=>{
      c.style.display=(!q||c.dataset.search.includes(q))&&(!cat||c.dataset.category===cat)?'':'none';
    });
  };
  root.querySelector('#marketSearch')?.addEventListener('input',applyFilter);
  root.querySelector('#marketCategory')?.addEventListener('change',applyFilter);
}

export function newListingFormHtml(){
  return `<div class="wrap">
  <h1>New listing</h1>
  <form class="card stack" data-form="new-listing" novalidate>
    <label class="f">Title<input name="title" maxlength="80" required></label>
    <label class="f">Category<select name="category">${CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></label>
    <label class="f">Price<input name="price" data-money type="text" inputmode="decimal" maxlength="20" required placeholder="$0.00" style="font-size:24px;font-weight:800;color:#16a34a"></label>
    <label class="f">Description<textarea name="description" maxlength="600"></textarea></label>
    <label class="f">Photos<input id="photoFiles" type="file" accept="image/*" multiple></label>
    <label class="f">Video <span class="small muted">(optional, 20 seconds max — watch a short ad to add it)</span><input id="videoFile" type="file" accept="video/*"></label>
    <p class="small muted">Listings stay up for 2 weeks. You can extend yours for 2 more weeks, or highlight it at the top for 24 hours, by watching a short ad.</p>
    <div class="pay-checks small">
      <label class="row"><input type="checkbox" name="allow_barter"> Allow trade</label>
      <label class="row"><input type="checkbox" name="allow_cash" checked> Accept cash</label>
      <label class="row"><input type="checkbox" name="accept_cashapp"> Accept Cash App</label>
      <label class="row"><input type="checkbox" name="accept_venmo"> Accept Venmo</label>
      <label class="row"><input type="checkbox" name="accept_zelle"> Accept Zelle</label>
      <label class="row"><input type="checkbox" name="allow_delivery" checked> Allow delivery</label>
    </div>
    <div class="err"></div>
    <button class="btn primary" type="submit">Post listing</button>
  </form></div>`;
}

async function uploadListingPhotos(userId, files){
  return Promise.all([...files].map(async file=>{
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop()}`;
    const {error} = await supabase.storage.from('listing-photos').upload(path, file);
    if(error) throw error;
    const {data} = supabase.storage.from('listing-photos').getPublicUrl(path);
    return data.publicUrl;
  }));
}

async function uploadListingVideo(userId, file){
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const {error} = await supabase.storage.from('listing-videos').upload(path, file);
  if(error) throw error;
  const {data} = supabase.storage.from('listing-videos').getPublicUrl(path);
  return data.publicUrl;
}

function videoDurationSeconds(file){
  return new Promise((resolve, reject)=>{
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = ()=>{ URL.revokeObjectURL(v.src); resolve(v.duration); };
    v.onerror = ()=>reject(new Error('Could not read that video file.'));
    v.src = URL.createObjectURL(file);
  });
}

// First 5 photos are free; ONE voluntary ad covers all extra photos
// (and the video too, if there is one) — then it posts by itself.
async function earnExtras(photoCount, hasVideo){
  const extras = [];
  if(photoCount > FREE_PHOTOS) extras.push(`${photoCount - FREE_PHOTOS} extra photo${photoCount - FREE_PHOTOS === 1 ? '' : 's'}`);
  if(hasVideo) extras.push('your video');
  if(!extras.length) return true;
  return showAdGate(`Watch one short ad to add ${extras.join(' and ')}. It posts automatically when the ad finishes.`);
}

export function wireNewListingForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-listing]');
  wireMoneyInputs(form);
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!d.title || !(parseMoney(d.price)>=0) || !String(d.price).trim()) throw new Error('Add a title and a price.');
      d.price = fmtMoney(parseMoney(d.price));
      const blocked = checkFields([d.title, d.description]);
      if(blocked) throw new Error(blocked);
      const fileInput = root.querySelector('#photoFiles');
      const photoCount = fileInput ? fileInput.files.length : 0;
      if(photoCount > MAX_PHOTOS) throw new Error(`Up to ${MAX_PHOTOS} photos.`);
      const videoInput = root.querySelector('#videoFile');
      const vf = (videoInput && videoInput.files.length) ? videoInput.files[0] : null;
      if(vf){
        if(vf.size > 50*1024*1024) throw new Error('That video is too large (50 MB max).');
        const secs = await videoDurationSeconds(vf);
        if(secs > 20.5) throw new Error(`That video is ${Math.round(secs)} seconds — 20 seconds max. Trim it and try again.`);
      }
      if(!(await earnExtras(photoCount, !!vf)))
        throw new Error(`No problem — remove the extras to post free, or watch the ad to keep them.`);
      const [photos, video_url] = await Promise.all([
        photoCount ? uploadListingPhotos(userId, fileInput.files) : Promise.resolve([]),
        vf ? uploadListingVideo(userId, vf) : Promise.resolve(null)
      ]);
      const {error} = await supabase.from('listings').insert({
        owner_id:userId, title:d.title.trim(), category:d.category, price:d.price.trim(),
        description:(d.description||'').trim(), photos, video_url,
        expires_at: new Date(Date.now() + 14*86400000).toISOString(),
        allow_full:true, allow_disc:true, allow_barter:!!d.allow_barter,
        allow_cash:!!d.allow_cash, allow_card:true, allow_delivery:!!d.allow_delivery,
        accept_cashapp:!!d.accept_cashapp, accept_venmo:!!d.accept_venmo, accept_zelle:!!d.accept_zelle
      });
      if(error) throw error;
      onDone();
    }catch(err){
      errBox.textContent = err.message || 'Could not post that listing.';
      busy(submitBtn,false);
    }
  });
}

export async function wireListingActions(root, onChanged, myId, isGuest=false){
  wireReportButtons(root);
  wireGuestBlocks(root);
  if(myId) wireDealButtons(root, myId, null, isGuest);
  root.querySelectorAll('[data-act=toggle-sold]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    await supabase.from('listings').update({sold: b.dataset.sold!=='true'}).eq('id', b.dataset.id);
    onChanged();
  }));
  root.querySelectorAll('[data-act=delete-listing]').forEach(b=>b.addEventListener('click', async ()=>{
    if(b.dataset.armed!=='1'){ b.dataset.armed='1'; b.textContent='Tap again to delete'; setTimeout(()=>{ b.dataset.armed=''; b.textContent='Delete'; },4000); return; }
    busy(b);
    const {data, error} = await supabase.from('listings').delete().eq('id', b.dataset.id).select('id');
    if(error){ alert(error.message); busy(b,false); b.dataset.armed=''; b.textContent='Delete'; return; }
    if(!data || !data.length){ alert('Could not delete that listing.'); busy(b,false); b.dataset.armed=''; b.textContent='Delete'; return; }
    onChanged();
  }));
  root.querySelectorAll('[data-act=highlight-listing]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    const ok = await showAdGate('Watch a short ad to highlight this listing at the top of the Marketplace for 24 hours.');
    if(!ok){ busy(b,false); return; }
    const {error} = await supabase.from('listings')
      .update({highlighted_until: new Date(Date.now() + 86400000).toISOString()})
      .eq('id', b.dataset.id);
    if(error){ alert(error.message); busy(b,false); return; }
    onChanged();
  }));
  root.querySelectorAll('[data-act=extend-listing]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    const ok = await showAdGate('Watch a short ad to keep this listing up for 2 more weeks.');
    if(!ok) return;
    const current = new Date(b.dataset.expires).getTime();
    const base = Math.max(current, Date.now());
    const {error} = await supabase.from('listings')
      .update({expires_at: new Date(base + 14*86400000).toISOString()})
      .eq('id', b.dataset.id);
    if(error){ alert(error.message); busy(b,false); return; }
    onChanged();
  }));
}
