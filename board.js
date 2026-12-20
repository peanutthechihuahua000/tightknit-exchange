import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { checkContent } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';

export function boardViewHtml(){
  return `<div class="wrap">
    <h1>Community board</h1>
    <p class="muted small">Keep it kind and clean.</p>
    <form class="card stack" data-form="new-post" novalidate>
      <textarea name="body" maxlength="500" placeholder="Share something with your neighbors..." required></textarea>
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
    ${p.author_id===myId?`<div class="row"><button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Delete</button></div>`
      :`<div class="row">${reportButtonHtml('post', p.id)}${canModerate?`<button class="btn sm danger" data-act="delete-post" data-id="${p.id}">Remove (admin)</button>`:''}</div>`}
  </div>`).join('');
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
      const {error} = await supabase.from('posts').insert({author_id:userId, body:d.body.trim()});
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
