import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { checkFields } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { getContacts } from './contacts.js';
import { wireDealButtons } from './deals.js';

export const JOB_CATEGORIES = ['General labor','Delivery & driving','Childcare','Pet care','Yard & outdoor','Cleaning','Repair & handy','Tutoring','Moving & hauling','Other'];

export function jobsViewHtml(){
  return `<div class="wrap">
    <div class="row between"><h1>Job board</h1><button class="btn primary" data-act="new-job">+ Post a job</button></div>
    <div id="jobResults" class="stack"></div>
  </div>`;
}

export async function renderJobs(root, myId, canModerate=false){
  const el = root.querySelector('#jobResults');
  el.innerHTML = '<p class="muted small">Loading…</p>';

  const [{data: jobs, error: jobsErr}, {data: myApps, error: appsErr}] = await Promise.all([
    supabase.from('jobs').select('*, profiles!jobs_owner_id_fkey(display_name)').order('created_at', {ascending:false}).limit(100),
    supabase.from('job_applications').select('*').eq('applicant_id', myId)
  ]);
  if(jobsErr){ el.innerHTML = `<p class="err">${esc(jobsErr.message)}</p>`; return; }
  if(!jobs.length){ el.innerHTML = '<div class="card muted">No jobs posted yet. Be the first.</div>'; return; }

  const myAppByJob = {};
  (myApps||[]).forEach(a=>{ myAppByJob[a.job_id] = a; });
  const contacts = await getContacts(jobs.map(j=>j.owner_id));

  el.innerHTML = jobs.map(j=>{
    const owner = { ...(j.profiles || {}), ...(contacts[j.owner_id] || {}) };
    const isOwner = j.owner_id === myId;
    const myApp = myAppByJob[j.id];
    let applySection = '';
    if(isOwner){
      applySection = `<div class="row">
        <button class="btn sm" data-act="job-toggle-applicants" data-id="${j.id}">View applicants</button>
        <button class="btn sm" data-act="job-toggle-filled" data-id="${j.id}" data-filled="${j.filled}">${j.filled?'Reopen':'Mark filled'}</button>
        <button class="btn sm danger" data-act="job-delete" data-id="${j.id}">Delete</button>
      </div><div class="stack" id="applicants-${j.id}" hidden></div>`;
    } else if(myApp){
      if(myApp.status === 'accepted'){
        applySection = `<div class="card small" style="background:var(--surface2)">
          <b>You're accepted!</b> Contact ${esc(owner.display_name||'the poster')}:
          ${owner.phone?`<div>📞 ${esc(owner.phone)}</div>`:''}
          ${owner.contact_email?`<div>✉️ ${esc(owner.contact_email)}</div>`:''}
          ${!owner.phone && !owner.contact_email ? '<div class="muted">No contact info on file yet for this neighbor.</div>':''}
          <button class="btn sm primary" data-deal data-other="${j.owner_id}" data-myrole="employee" data-otherrole="employer" data-kind="job" data-title="Job: ${esc(j.title)}">Start job in app</button>
        </div>`;
      } else if(myApp.status === 'declined'){
        applySection = `<p class="small muted">You applied — the poster went with someone else.</p>`;
      } else if(myApp.status === 'withdrawn'){
        applySection = `<button class="btn sm" data-act="job-apply" data-id="${j.id}">Apply again</button>`;
      } else {
        applySection = `<div class="row"><span class="pill">Applied — waiting to hear back</span><button class="btn sm" data-act="job-withdraw" data-id="${j.id}" data-appid="${myApp.id}">Withdraw</button></div>`;
      }
    } else if(!j.filled){
      applySection = `<button class="btn sm primary" data-act="job-apply" data-id="${j.id}">Apply</button>`;
    }
    return `<div class="card stack">
      <div class="row between">
        <span class="pill">${esc(j.category)}</span>
        <span class="pill ${j.filled?'':'green'}">${j.filled?'Filled':'Hiring'}</span>
      </div>
      <b>${esc(j.title)}</b>
      ${j.pay?`<div class="small">${esc(j.pay)}</div>`:''}
      <p>${esc(j.description)}</p>
      <div class="small muted">Posted by ${esc(owner.display_name||'a neighbor')} · ${new Date(j.created_at).toLocaleDateString()}</div>
      ${applySection}
      ${!isOwner?`<div class="row">${reportButtonHtml('job', j.id)}${canModerate?`<button class="btn sm danger" data-act="job-delete" data-id="${j.id}">Remove (admin)</button>`:''}</div>`:''}
    </div>`;
  }).join('');

  wireReportButtons(root);
  wireDealButtons(root, myId);
  root.querySelectorAll('[data-act=job-toggle-applicants]').forEach(b=>b.addEventListener('click', async ()=>{
    const box = root.querySelector(`#applicants-${b.dataset.id}`);
    box.hidden = !box.hidden;
    if(!box.hidden) await renderApplicants(box, b.dataset.id);
  }));
  root.querySelectorAll('[data-act=job-toggle-filled]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('jobs').update({filled: b.dataset.filled !== 'true'}).eq('id', b.dataset.id);
    renderJobs(root, myId, canModerate);
  }));
  root.querySelectorAll('[data-act=job-delete]').forEach(b=>b.addEventListener('click', async ()=>{
    if(!confirm('Delete this job post?')) return;
    await supabase.from('jobs').delete().eq('id', b.dataset.id);
    renderJobs(root, myId, canModerate);
  }));
  root.querySelectorAll('[data-act=job-apply]').forEach(b=>b.addEventListener('click', async ()=>{
    const {error} = await supabase.from('job_applications').insert({job_id:b.dataset.id, applicant_id:myId, status:'pending'});
    if(error){ alert(error.message); return; }
    renderJobs(root, myId, canModerate);
  }));
  root.querySelectorAll('[data-act=job-withdraw]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('job_applications').update({status:'withdrawn'}).eq('id', b.dataset.appid);
    renderJobs(root, myId, canModerate);
  }));
}

async function renderApplicants(box, jobId){
  box.innerHTML = '<p class="small muted">Loading applicants…</p>';
  const {data, error} = await supabase.from('job_applications')
    .select('*, profiles!job_applications_applicant_id_fkey(display_name)')
    .eq('job_id', jobId).order('created_at', {ascending:true});
  if(error){ box.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ box.innerHTML = '<p class="small muted">No applicants yet.</p>'; return; }
  const contacts = await getContacts(data.map(a=>a.applicant_id));
  box.innerHTML = data.map(a=>{
    const p = { ...(a.profiles || {}), ...(contacts[a.applicant_id] || {}) };
    return `<div class="card small">
      <b>${esc(p.display_name||'A neighbor')}</b> <span class="pill">${esc(a.status)}</span>
      ${a.message?`<p>${esc(a.message)}</p>`:''}
      ${a.status==='accepted' ? `${p.phone?`<div>📞 ${esc(p.phone)}</div>`:''}${p.contact_email?`<div>✉️ ${esc(p.contact_email)}</div>`:''}` : ''}
      ${a.status==='pending' ? `<div class="row">
        <button class="btn sm primary" data-act="app-accept" data-id="${a.id}">Accept</button>
        <button class="btn sm" data-act="app-decline" data-id="${a.id}">Decline</button>
      </div>` : ''}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-act=app-accept]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('job_applications').update({status:'accepted'}).eq('id', b.dataset.id);
    renderApplicants(box, jobId);
  }));
  box.querySelectorAll('[data-act=app-decline]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('job_applications').update({status:'declined'}).eq('id', b.dataset.id);
    renderApplicants(box, jobId);
  }));
}

export function newJobFormHtml(){
  return `<div class="wrap">
  <h1>Post a job</h1>
  <form class="card stack" data-form="new-job" novalidate>
    <label class="f">Title<input name="title" maxlength="100" required placeholder="e.g. Need help moving a couch this Saturday"></label>
    <label class="f">Category<select name="category">${JOB_CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></label>
    <label class="f">Pay <span class="muted small">(optional — whatever you're offering)</span><input name="pay" maxlength="40" placeholder="e.g. $20/hr or $40 flat"></label>
    <label class="f">Description<textarea name="description" maxlength="600" required></textarea></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Post job</button>
  </form></div>`;
}

export function wireNewJobForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-job]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    try{
      if(!d.title.trim() || !d.description.trim()) throw new Error('Give the job a title and a description.');
      const blocked = checkFields([d.title, d.description]);
      if(blocked) throw new Error(blocked);
      const {error} = await supabase.from('jobs').insert({
        owner_id:userId, title:d.title.trim(), category:d.category, pay:(d.pay||'').trim(), description:d.description.trim()
      });
      if(error) throw error;
      onDone();
    }catch(err){ errBox.textContent = err.message || 'Could not post that job.'; }
  });
}
