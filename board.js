import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { checkContent } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { showAdGate } from './ads.js';

const FREE_PHOTOS = 5;
const MAX_PHOTOS = 10;

export function boardViewHtml(){
  return `<div class="wrap">
    <h1>Community board</h1>
    <p class="muted small">Keep it kind and clean.</p>
    <form class="card stack" data-form="new-post" novalidate>
      <textarea name="body" maxlength="500" placeholder="Share something with your neighbors..." required></textarea>
      <label class="f">Photos <span class="small muted">(5 included free — each extra photo, up to ${MAX_PHOTOS}, asks you to watch a short ad)</span><input id="postPhotoFiles" type="file" accept="image/*" multiple></label>
      <div class="err"></div>
      <button class="btn primary" type="submit">Post</button>
    </form>
    <div id="postResults" class="stack"></div>
  </div>`;
}

export async function renderPosts(root, myId, canModerate=false){
  const el = root.querySelector('#postResults');
  el.innerHTML = '<p class="muted small">Loading…</p>';
  const {data, error} = await supabase.from('posts').select('*, profiles!posts_author_id_fkey(display_name)').order('created_at',{ascending:false}).limit(100);
  if(error){ el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ el.innerHTML = '<div class="card muted">No posts yet.</div>'; return; }
  el.innerHTML = data.map(p=>`<div class="card stack">
    <div class="small muted">${esc(p.profiles?p.profiles.display_name:'A neighbor')} · ${new Date(p.created_at).toLocaleString()}</div>
    <div>${esc(p.body)}</div>
    ${(p.photos && p.photos.length) ? `<div class="photo-grid">${p.photos.map(ph=>`<img src="${esc(ph)}">`).join('')}</div>` : ''}
    ${p.author_id===myId?`<div class="row"><button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Delete</button></div>`
      :`<div class="row">${reportButtonHtml('post', p.id)}${canModerate?`<button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Remove (admin)</button>`:''}</div>`}
  </div>`).join('');
}

async function uploadPostPhotos(userId, files){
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

export function wireBoardForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-post]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    try{
      if(!d.body || !d.body.trim()) throw new Error('Write something first.');
      const blocked = checkContent(d.body);
      if(blocked) throw new Error(blocked);
      let photos = [];
      const fileInput = root.querySelector('#postPhotoFiles');
      if(fileInput && fileInput.files.length){
        if(fileInput.files.length > MAX_PHOTOS) throw new Error(`Up to ${MAX_PHOTOS} photos.`);
        for(let i = FREE_PHOTOS; i < fileInput.files.length; i++){
          const ok = await showAdGate(`Photo ${i+1} of ${fileInput.files.length}: the first ${FREE_PHOTOS} photos are free. Watch a short ad to add this extra photo.`);
          if(!ok) throw new Error(`No problem — remove the extra photos to post with ${FREE_PHOTOS}, or watch the ad to keep them.`);
        }
        photos = await uploadPostPhotos(userId, fileInput.files);
      }
      const {error} = await supabase.from('posts').insert({author_id:userId, body:d.body.trim(), photos});
      if(error) throw error;
      form.reset();
      onDone();
    }catch(err){ errBox.textContent = err.message; }
  });
}

export function wireBoardActions(root, onChanged){
  wireReportButtons(root);
  root.querySelectorAll('[data-act=delete-post]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('posts').delete().eq('id', b.dataset.id);
    onChanged();
  }));
}
