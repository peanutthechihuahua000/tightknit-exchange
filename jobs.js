import { supabase } from './supabaseClient.js';
import { esc, busy, loadingHtml, dotsHtml, guestBadgeHtml, wireGuestBlocks } from './auth.js';
import { checkFields } from './moderation.js';
import { reportButtonHtml, wireReportButtons } from './reports.js';
import { getContacts } from './contacts.js';
import { wireDealButtons, wireMoneyInputs, parseMoney, fmtMoney } from './deals.js';

export const JOB_CATEGORIES = ['General labor','Delivery & driving','Childcare','Pet care','Yard & outdoor','Cleaning','Repair & handy','Tutoring','Moving & hauling','Other'];

export function jobsViewHtml(isGuest=false){
  return `<div class="wrap">
    <div class="row between"><h1>Job board</h1><button class="btn primary" ${isGuest?'data-guest-block="post a job and hire"':'data-act="new-job"'}>+ Post a job</button></div>
    <div class="row" style="gap:6px;margin:8px 0"><input id="jobSearch" placeholder="Search" style="flex:1"><select id="jobCategory"><option value="">All</option>${JOB_CATEGORIES.map(c=>`<option>${c}</option>`).join('')}</select></div>
    <div id="jobResults" class="stack"></div>
  </div>`;
}

export async function renderJobs(root, myId, canModerate=false, isGuest=false){
  const el = root.querySelector('#jobResults');
  el.innerHTML = loadingHtml;

  const [{data: jobs, error: jobsErr}, {data: myApps, error: appsErr}] = await Promise.all([
    supabase.from('jobs').select('*, profiles!jobs_owner_id_fkey(display_name)').order('created_at', {ascending:false}).limit(100),
    supabase.from('job_applications').select('*').eq('applicant_id', myId)
  ]);
  if(jobsErr){ el.innerHTML = `<p class="err">${esc(jobsErr.message)}</p>`; return; }
  if(!jobs.length){ el.innerHTML = '<div class="card muted">No jobs posted yet. Be the first.</div>'; return; }

  const myAppByJob = {};
  (myApps||[]).forEach(a=>{ myAppByJob[a.job_id] = a; });
  const contacts = await getContacts(jobs.map(j=>j.owner_id));
  const guestOwners = new Set();
  {
    const gr = await supabase.from('profiles').select('id,is_guest')
      .in('id', [...new Set(jobs.map(j=>j.owner_id))]);
    if(!gr.error) (gr.data||[]).forEach(p=>{ if(p.is_guest) guestOwners.add(p.id); });
  }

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
          <b>You're accepted!</b> Contact <span class="notranslate">${esc(owner.display_name||'the poster')}</span>:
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
      applySection = isGuest
        ? `<button class="btn sm primary" data-guest-block="apply for jobs">Apply</button>`
        : `<button class="btn sm primary" data-act="job-apply" data-id="${j.id}">Apply</button>`;
    }
    return `<div data-filter-card data-category="${esc(j.category)}" data-search="${esc((j.title+' '+j.category+' '+j.description+' '+(j.pay||'')+' '+(owner.display_name||'')).toLowerCase())}" class="card stack">
      <div class="row between">
        <span class="pill">${esc(j.category)}</span>
        <span class="pill ${j.filled?'':'green'}">${j.filled?'Filled':'Hiring'}</span>
      </div>
      <b>${esc(j.title)}</b>
      ${j.pay?`<div style="color:#16a34a;font-weight:800;font-size:28px;line-height:1.2">${esc(j.pay)}</div>`:''}
      <p>${esc(j.description)}</p>
      <div class="small muted">Posted by <span class="notranslate">${esc(owner.display_name||'a neighbor')}</span> ${guestOwners.has(j.owner_id)?guestBadgeHtml:''} · ${new Date(j.created_at).toLocaleDateString()}</div>
      ${applySection}
      ${!isOwner?`<div class="row">${reportButtonHtml('job', j.id)}${canModerate?`<button class="btn sm danger" data-act="job-delete" data-id="${j.id}">Remove (admin)</button>`:''}</div>`:''}
    </div>`;
  }).join('');

  const applyFilter=()=>{
    const q=(root.querySelector('#jobSearch')?.value||'').toLowerCase().trim();
    const cat=root.querySelector('#jobCategory')?.value||'';
    el.querySelectorAll('[data-filter-card]').forEach(c=>{
      c.style.display=(!q||c.dataset.search.includes(q))&&(!cat||c.dataset.category===cat)?'':'none';
    });
  };
  root.querySelector('#jobSearch')?.addEventListener('input',applyFilter);
  root.querySelector('#jobCategory')?.addEventListener('change',applyFilter);
  wireReportButtons(root);
  wireGuestBlocks(root);
  wireDealButtons(root, myId, null, isGuest);
  root.querySelectorAll('[data-act=job-toggle-applicants]').forEach(b=>b.addEventListener('click', async ()=>{
    const box = root.querySelector(`#applicants-${b.dataset.id}`);
    box.hidden = !box.hidden;
    if(!box.hidden) await renderApplicants(box, b.dataset.id);
  }));
  root.querySelectorAll('[data-act=job-toggle-filled]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('jobs').update({filled: b.dataset.filled !== 'true'}).eq('id', b.dataset.id);
    renderJobs(root, myId, canModerate, isGuest);
  }));
  root.querySelectorAll('[data-act=job-delete]').forEach(b=>b.addEventListener('click', async ()=>{
    if(b.dataset.armed!=='1'){ b.dataset.armed='1'; b.textContent='Tap again to delete'; setTimeout(()=>{ b.dataset.armed=''; b.textContent='Delete'; },4000); return; }
    busy(b);
    const {data, error} = await supabase.from('jobs').delete().eq('id', b.dataset.id).select('id');
    if(error){ alert(error.message); busy(b,false); b.dataset.armed=''; b.textContent='Delete'; return; }
    if(!data || !data.length){ alert('Could not delete that job post.'); busy(b,false); b.dataset.armed=''; b.textContent='Delete'; return; }
    renderJobs(root, myId, canModerate, isGuest);
  }));
  root.querySelectorAll('[data-act=job-apply]').forEach(b=>b.addEventListener('click', async ()=>{
    const app = await applicationForm(myId);
    if(!app) return;
    const {error} = await supabase.from('job_applications').insert({job_id:b.dataset.id, applicant_id:myId, status:'pending', stage:'applied', ...app});
    if(error){ alert(error.message); return; }
    renderJobs(root, myId, canModerate, isGuest);
  }));
  root.querySelectorAll('[data-act=job-withdraw]').forEach(b=>b.addEventListener('click', async ()=>{
    await supabase.from('job_applications').update({status:'withdrawn'}).eq('id', b.dataset.appid);
    renderJobs(root, myId, canModerate, isGuest);
  }));
}


function applicationForm(myId){
  return new Promise(resolve=>{
    const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
    overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
      <h2 style="margin-top:0">Apply</h2>
      <label class="f">About you / experience<textarea data-app-message maxlength="800" placeholder="Tell the employer about yourself"></textarea></label>
      <label class="f">Resume<input data-app-resume type="file" accept=".pdf,.doc,.docx,image/*"></label>
      <div class="err" data-app-err></div>
      <button class="btn primary" data-app-send>Send application</button>
      <button class="btn" data-app-cancel>Cancel</button>
    </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-app-cancel]').onclick=()=>{ overlay.remove(); resolve(null); };
    overlay.querySelector('[data-app-send]').onclick=async e=>{
      busy(e.currentTarget);
      let resume_url=null;
      const file=overlay.querySelector('[data-app-resume]').files[0];
      try{
        if(file){
          const path=`${myId}/resume-${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]/g,'_')}`;
          const {error}=await supabase.storage.from('listing-photos').upload(path,file);
          if(error) throw error;
          resume_url=supabase.storage.from('listing-photos').getPublicUrl(path).data.publicUrl;
        }
      }catch(err){ overlay.querySelector('[data-app-err]').textContent=err.message; busy(e.currentTarget,false); return; }
      overlay.remove();
      resolve({message:overlay.querySelector('[data-app-message]').value.trim(), resume_url});
    };
  });
}

async function renderApplicants(box, jobId){
  box.innerHTML = '<p class="small muted">'+dotsHtml+'</p>';
  const {data, error} = await supabase.from('job_applications')
    .select('*, profiles!job_applications_applicant_id_fkey(display_name)')
    .eq('job_id', jobId).order('created_at', {ascending:true});
  if(error){ box.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if(!data.length){ box.innerHTML = '<p class="small muted">No applicants yet.</p>'; return; }
  const contacts = await getContacts(data.map(a=>a.applicant_id));
  box.innerHTML = data.map(a=>{
    const p = { ...(a.profiles || {}), ...(contacts[a.applicant_id] || {}) };
    return `<div class="card small">
      <b class="notranslate">${esc(p.display_name||'A neighbor')}</b> <span class="pill">${esc(a.status)}</span>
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
    <label class="f">Pay <span class="muted small">(optional)</span><span class="row" style="gap:6px"><input name="pay" data-money type="text" inputmode="decimal" maxlength="20" placeholder="$0.00" style="flex:1;font-size:24px;font-weight:800;color:#16a34a"><select name="pay_per" style="flex:0 0 auto"><option value="">flat</option><option value="/hr">/hr</option></select></span></label>
    <label class="f">Description<textarea name="description" maxlength="600" required></textarea></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Post job</button>
  </form></div>`;
}

export function wireNewJobForm(root, userId, onDone){
  const form = root.querySelector('form[data-form=new-job]');
  wireMoneyInputs(form);
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!d.title.trim() || !d.description.trim()) throw new Error('Give the job a title and a description.');
      const blocked = checkFields([d.title, d.description]);
      if(blocked) throw new Error(blocked);
      const {error} = await supabase.from('jobs').insert({
        owner_id:userId, title:d.title.trim(), category:d.category, pay:(String(d.pay||'').trim()?fmtMoney(parseMoney(d.pay))+(d.pay_per||''):''), description:d.description.trim()
      });
      if(error) throw error;
      onDone();
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message || 'Could not post that job.'; }
  });
}
