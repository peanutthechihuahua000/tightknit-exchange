import { supabase } from './supabaseClient.js';
import { esc, busy, loadingHtml, guestBadgeHtml, wireGuestBlocks } from './auth.js';
import { checkFields } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';

export const ALERT_TYPES = ['Lost pet','Found pet','Safety','Road closure','Weather','Scam warning','Other'];

export function alertsViewHtml(isGuest=false){
  return `<div class="wrap">
    <div class="row between"><h1>Local alerts</h1><button class="btn primary" ${isGuest?'data-guest-block="post a local alert"':'data-act="new-alert"'}>+ New alert</button></div>
    <div id="alertResults" class="stack"></div>
  </div>`;
}

export async function renderAlerts(root, myId, canModerate=false){
  const el = root.querySelector('#alertResults');
  el.innerHTML = loadingHtml;
  const {data, error} = await supabase.from('alerts')
    .select('*, profiles!alerts_author_id_fkey(display_name)')
    .order('created_at',{ascending:false}).limit(100);
  if(error){ el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ el.innerHTML = '<div class="card muted">No alerts right now.</div>'; return; }
  const guestAuthors = new Set();
  {
    const gr = await supabase.from('profiles').select('id,is_guest')
      .in('id', [...new Set(data.map(a=>a.author_id))]);
    if(!gr.error) (gr.data||[]).forEach(p=>{ if(p.is_guest) guestAuthors.add(p.id); });
  }
  el.innerHTML = data.map(a=>{
    const author = a.profiles || {};
    return `<div class="card stack">
      <div class="row between">
        <span class="pill ${a.type==='Safety'||a.type==='Scam warning'?'alert':''}">${esc(a.type)}</span>
        ${a.resolved?'<span class="pill">Resolved</span>':''}
      </div>
      <b>${esc(a.title)}</b>
      ${a.details?`<p>${esc(a.details)}</p>`:''}
      <div class="small muted">Posted by <span class="notranslate">${esc(author.display_name||'a neighbor')}</span> ${guestAuthors.has(a.author_id)?guestBadgeHtml:''} · ${new Date(a.created_at).toLocaleString()}</div>
      ${a.author_id===myId?`<div class="row">
        <button class="btn sm" data-act="toggle-resolved" data-id="${a.id}" data-resolved="${a.resolved}">${a.resolved?'Mark unresolved':'Mark resolved'}</button>
        <button class="btn sm danger" data-act="delete-alert" data-id="${a.id}">Delete</button>
      </div>`
      :`<div class="row">${reportButtonHtml('alert', a.id)}${canModerate?`<button class="btn sm danger" data-act="delete-alert" data-id="${a.id}">Remove (admin)</button>`:''}</div>`}
    </div>`;
  }).join('');
}

export function newAlertFormHtml(){
  return `<div class="wrap">
  <h1>Post a local alert</h1>
  <p class="small muted">For things your neighbors should know about right now — not for ads or requests, those go on the board or marketplace.</p>
  <form class="card stack" data-form="new-alert" novalidate>
    <label class="f">Type<select name="type">${ALERT_TYPES.map(t=>`<option>${t}</option>`).join('')}</select></label>
    <label class="f">Title<input name="title" maxlength="100" required placeholder="e.g. Missing orange tabby near Elm St"></label>
    <label class="f">Details<textarea name="details" maxlength="500"></textarea></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Post alert</button>
  </form></div>`;
}

export function wireNewAlertForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-alert]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!d.title || !d.title.trim()) throw new Error('Give the alert a title.');
      const blocked = checkFields([d.title, d.details], {allowDiscussion:true});
      if(blocked) throw new Error(blocked);
      const {error} = await supabase.from('alerts').insert({
        author_id:userId, type:d.type, title:d.title.trim(), details:(d.details||'').trim()
      });
      if(error) throw error;
      onDone();
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message || 'Could not post that alert.'; }
  });
}

export function wireAlertActions(root, onChanged){
  wireReportButtons(root);
  wireGuestBlocks(root);
  root.querySelectorAll('[data-act=toggle-resolved]').forEach(b=>b.addEventListener('click', async ()=>{
    busy(b);
    await supabase.from('alerts').update({resolved: b.dataset.resolved!=='true'}).eq('id', b.dataset.id);
    onChanged();
  }));
  root.querySelectorAll('[data-act=delete-alert]').forEach(b=>b.addEventListener('click', async ()=>{
    if(!confirm('Delete this alert?')) return;
    await supabase.from('alerts').delete().eq('id', b.dataset.id);
    onChanged();
  }));
}
