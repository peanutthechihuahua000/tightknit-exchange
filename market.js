import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { checkFields } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { getContacts } from './contacts.js';

export const CATEGORIES = ['Furniture','Clothing','Tools','Produce','Baked goods','Electronics','Household','Other'];

export function marketViewHtml(){
  return `<div class="wrap">
    <div class="row between"><h1>Marketplace</h1><button class="btn primary" data-act="new-listing">+ New listing</button></div>
    <div id="listingResults" class="stack"></div>
  </div>`;
}

export async function renderListings(root, myId, canModerate=false){
  const el = root.querySelector('#listingResults');
  el.innerHTML = '<p class="muted small">Loading…</p>';
  const {data, error} = await supabase.from('listings').select('*, profiles!listings_owner_id_fkey(display_name)').order('created_at',{ascending:false});
  if(error){ el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ el.innerHTML = '<div class="card muted">No listings yet. Be the first to post one!</div>'; return; }
  const contacts = await getContacts(data.map(l=>l.owner_id));
  el.innerHTML = data.map(l=>{
    const seller = { ...(l.profiles || {}), ...(contacts[l.owner_id] || {}) };
    const photos = (l.photos||[]);
    return `<div class="card stack">
      <div class="row between"><b>${esc(l.title)}</b>${l.sold?'<span class="pill">Sold</span>':'<span class="pill green">Available</span>'}</div>
      <div class="small muted">${esc(l.category)} · ${esc(l.price)} · listed by ${esc(seller.display_name||'a neighbor')}</div>
      ${photos.length?`<div class="photo-grid">${photos.map(p=>`<img src="${esc(p)}">`).join('')}</div>`:''}
      <p>${esc(l.description||'')}</p>
      <div class="small muted">${l.allow_full?'Asking price':''} ${l.allow_disc?'· Offers welcome':''} ${l.allow_barter?'· Open to barter':''} ${l.allow_cash?'· Cash ok':''} ${l.allow_delivery?'· Delivery possible':''}</div>
      ${l.owner_id===myId?`<div class="row"><button class="btn sm" data-act="toggle-sold" data-id="${l.id}" data-sold="${l.sold}">${l.sold?'Mark available':'Mark sold'}</button><button class="btn sm danger" data-act="delete-listing" data-id="${l.id}">Delete</button></div>`
        :`<div class="small">Contact ${esc(seller.display_name||'the seller')}: ${esc(seller.phone||'no phone')} · ${esc(seller.contact_email||'no email')}</div>
          <div class="row">${reportButtonHtml('listing', l.id)}${canModerate?`<button class="btn sm danger" data-act="delete-listing" data-id="${l.id}">Remove (admin)</button>`:''}</div>`}
    </div>`;
  }).join('');
}

export function newListingFormHtml(){
  return `<div class="wrap">
  <h1>New listing</h1>
  <form class="card stack" data-form="new-listing" novalidate>
    <label class="f">Title<input name="title" maxlength="80" required></label>
    <label class="f">Category<select name="category">${CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></label>
    <label class="f">Price<input name="price" maxlength="40" required placeholder="$20, free, negotiable..."></label>
    <label class="f">Description<textarea name="description" maxlength="600"></textarea></label>
    <label class="f">Photos <span class="small muted">(up to 6)</span><input id="photoFiles" type="file" accept="image/*" multiple></label>
    <div class="row small">
      <label class="row"><input type="checkbox" name="allow_full" checked> Accept asking price</label>
      <label class="row"><input type="checkbox" name="allow_disc"> Accept offers</label>
      <label class="row"><input type="checkbox" name="allow_barter"> Allow barter</label>
      <label class="row"><input type="checkbox" name="allow_cash" checked> Accept cash</label>
      <label class="row"><input type="checkbox" name="allow_delivery" checked> Allow delivery</label>
    </div>
    <div class="err"></div>
    <button class="btn primary" type="submit">Post listing</button>
  </form></div>`;
}

async function uploadListingPhotos(userId, files){
  const urls = [];
  for(const file of files){
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop()}`;
    const {error} = await supabase.storage.from('listing-photos').upload(path, file);
    if(error) throw error;
    const {data} = supabase.storage.from('listing-photos').getPublicUrl(path);
    urls.push(data.publicUrl);
  }
  return urls;
}

export function wireNewListingForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-listing]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    try{
      if(!d.title || !d.price) throw new Error('Add a title and a price.');
      const blocked = checkFields([d.title, d.description]);
      if(blocked) throw new Error(blocked);
      const fileInput = root.querySelector('#photoFiles');
      let photos = [];
      if(fileInput && fileInput.files.length){
        if(fileInput.files.length > 6) throw new Error('Up to 6 photos.');
        photos = await uploadListingPhotos(userId, fileInput.files);
      }
      const {error} = await supabase.from('listings').insert({
        owner_id:userId, title:d.title.trim(), category:d.category, price:d.price.trim(),
        description:(d.description||'').trim(), photos,
        allow_full:!!d.allow_full, allow_disc:!!d.allow_disc, allow_barter:!!d.allow_barter,
        allow_cash:!!d.allow_cash, allow_delivery:!!d.allow_delivery
      });
      if(error) throw error;
      onDone();
    }catch(err){ errBox.textContent = err.message || 'Could not post that listing.'; }
  });
}

export async function wireListingActions(root, onChanged){
  wireReportButtons(root);
  root.querySelectorAll('[data-act=toggle-sold]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('listings').update({sold: b.dataset.sold!=='true'}).eq('id', b.dataset.id);
    onChanged();
  }));
  root.querySelectorAll('[data-act=delete-listing]').forEach(b=>b.addEventListener('click', async ()=>{
    if(!confirm('Delete this listing?')) return;
    await supabase.from('listings').delete().eq('id', b.dataset.id);
    onChanged();
  }));
}
