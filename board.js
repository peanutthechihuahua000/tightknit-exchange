import { supabase } from './supabaseClient.js';
import { esc, busy, loadingHtml, guestBadgeHtml } from './auth.js';
import { checkContent } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { showAdGate } from './ads.js';

const FREE_PHOTOS = 5;
const MAX_PHOTOS = 10;

export function boardViewHtml(isGuest=false){
  return `<div class="wrap">
    <h1>Community board</h1>
    ${isGuest?`<div class="card stack"><b>Guests can read the board.</b><span class="small muted">Create a free account in the Me tab to post and reply.</span></div>`:''}
    <form class="card stack" data-form="new-post" novalidate ${isGuest?'hidden':''}>
      <textarea name="body" maxlength="500" placeholder="Share something with your neighbors..." required></textarea>
      <label class="f">Photos<input id="postPhotoFiles" type="file" accept="image/*" multiple></label>
      <div class="err"></div>
      <button class="btn primary" type="submit">Post</button>
    </form>
    <div id="postResults" class="stack"></div>
  </div>`;
}

export async function renderPosts(root, myId, canModerate=false, isGuest=false){
  const el = root.querySelector('#postResults');
  el.innerHTML = loadingHtml;
  const {data, error} = await supabase.from('posts').select('*, profiles!posts_author_id_fkey(display_name)').order('created_at',{ascending:false}).limit(100);
  if(error){ el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ el.innerHTML = '<div class="card muted">No posts yet.</div>'; return; }
  // Replies (v117). If the SQL has not run yet, posts still show.
  let comments=[];
  const cr = await supabase.from('post_comments').select('*')
    .in('post_id', data.map(p=>p.id)).order('created_at',{ascending:true}).limit(500);
  if(!cr.error) comments = cr.data||[];
  const cIds=[...new Set(comments.map(c=>c.author_id))];
  const {data:cProfs}=cIds.length?await supabase.from('profiles').select('id,display_name').in('id',cIds):{data:[]};
  const cNames={}; (cProfs||[]).forEach(p=>cNames[p.id]=p.display_name);
  const guestAuthors = new Set();
  {
    const ids=[...new Set([...data.map(p=>p.author_id), ...cIds])];
    const gr = await supabase.from('profiles').select('id,is_guest').in('id', ids);
    if(!gr.error) (gr.data||[]).forEach(p=>{ if(p.is_guest) guestAuthors.add(p.id); });
  }
  const byPost={}; comments.forEach(c=>(byPost[c.post_id]=byPost[c.post_id]||[]).push(c));
  el.innerHTML = data.map(p=>`<div class="card stack">
    <div class="small muted"><span class="notranslate">${esc(p.profiles?p.profiles.display_name:'A neighbor')}</span> ${guestAuthors.has(p.author_id)?guestBadgeHtml:''} · ${new Date(p.created_at).toLocaleString()}</div>
    <div>${esc(p.body)}</div>
    ${(p.photos && p.photos.length) ? `<div class="photo-grid">${p.photos.map(ph=>`<img src="${esc(ph)}">`).join('')}</div>` : ''}
    ${p.author_id===myId?`<div class="row"><button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Delete</button></div>`
      :`<div class="row">${reportButtonHtml('post', p.id)}${canModerate?`<button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Remove (admin)</button>`:''}</div>`}
    <div class="stack" style="gap:6px;border-top:1px solid var(--border,#ddd);padding-top:8px">
      ${(byPost[p.id]||[]).map(c=>`<div class="small">
        <b class="notranslate">${esc(cNames[c.author_id]||'A neighbor')}</b> ${guestAuthors.has(c.author_id)?guestBadgeHtml:''} <span class="muted">${new Date(c.created_at).toLocaleString()}</span>
        <div>${esc(c.body)}</div>
        ${(c.author_id===myId||canModerate)?`<button class="btn sm danger" data-act="delete-comment" data-id="${c.id}">Delete</button>`:''}
      </div>`).join('')}
      ${isGuest?'':`<form data-comment-form="${p.id}" class="row" style="gap:6px">
        <input name="body" maxlength="500" placeholder="Reply..." style="flex:1" required>
        <button class="btn sm primary" type="submit">Reply</button>
      </form>`}
      <div class="err" data-comment-err="${p.id}"></div>
    </div>
  </div>`).join('');
}

async function uploadPostPhotos(userId, files){
  return Promise.all([...files].map(async file=>{
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop()}`;
    const {error} = await supabase.storage.from('listing-photos').upload(path, file);
    if(error) throw error;
    const {data} = supabase.storage.from('listing-photos').getPublicUrl(path);
    return data.publicUrl;
  }));
}

export function wireBoardForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-post]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!d.body || !d.body.trim()) throw new Error('Write something first.');
      const blocked = checkContent(d.body);
      if(blocked) throw new Error(blocked);
      let photos = [];
      const fileInput = root.querySelector('#postPhotoFiles');
      if(fileInput && fileInput.files.length){
        if(fileInput.files.length > MAX_PHOTOS) throw new Error(`Up to ${MAX_PHOTOS} photos.`);
        if(fileInput.files.length > FREE_PHOTOS){
          const extra = fileInput.files.length - FREE_PHOTOS;
          const ok = await showAdGate(`Watch one short ad to add ${extra} extra photo${extra===1?'':'s'}. It posts automatically when the ad finishes.`);
          if(!ok) throw new Error(`No problem — remove the extra photos to post with ${FREE_PHOTOS}, or watch the ad to keep them.`);
        }
        photos = await uploadPostPhotos(userId, fileInput.files);
      }
      const {error} = await supabase.from('posts').insert({author_id:userId, body:d.body.trim(), photos});
      if(error) throw error;
      form.reset();
      onDone();
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message; }
  });
}

export function wireBoardActions(root, onChanged){
  wireReportButtons(root);
  root.querySelectorAll('[data-act=delete-post]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    await supabase.from('posts').delete().eq('id', b.dataset.id);
    onChanged();
  }));
  root.querySelectorAll('[data-act=delete-comment]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    await supabase.from('post_comments').delete().eq('id', b.dataset.id);
    onChanged();
  }));
  root.querySelectorAll('[data-comment-form]').forEach(form=>{
    form.addEventListener('submit', async e=>{
      e.preventDefault();
      const postId=form.dataset.commentForm;
      const errBox=root.querySelector(`[data-comment-err="${postId}"]`);
      const body=form.querySelector('input[name=body]').value.trim();
      const btn=form.querySelector('button[type=submit]');
      if(errBox) errBox.textContent='';
      if(!body) return;
      const blocked=checkContent(body);
      if(blocked){ if(errBox) errBox.textContent=blocked; return; }
      busy(btn);
      const {data:{user}} = await supabase.auth.getUser();
      const {error}=await supabase.from('post_comments')
        .insert({post_id:postId, author_id:user.id, body});
      if(error){ busy(btn,false); if(errBox) errBox.textContent=error.message; return; }
      onChanged();
    });
  });
}
