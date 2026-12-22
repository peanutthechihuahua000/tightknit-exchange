import { supabase } from './supabaseClient.js';
import { esc, busy, guestBadgeHtml } from './auth.js';
import { checkFields } from './moderation.js';
import { wireMoneyInputs, parseMoney, fmtMoney } from './deals.js';
import { holidayToggleHtml, wireHolidayToggle } from './holiday.js';

export function setupFormHtml(){
  return `<div class="wrap" style="padding-top:30px">
  <h1>Set up your profile</h1>
  <p class="muted small">This is what neighbors will see. You can change it anytime.</p>
  <form class="card stack" data-form="setup" novalidate>
    <label class="f">Username <span class="muted small">(letters, numbers, underscores)</span><input name="username" maxlength="20" required pattern="[A-Za-z0-9_]{3,20}"></label>
    <label class="f">Display name<input name="display_name" maxlength="40" required></label>
    <label class="f">ZIP<input name="zip" maxlength="10" inputmode="numeric" placeholder="ZIP"></label>
    <div class="row"><img class="avatar" id="setupAvatarPreview" style="width:64px;height:64px;visibility:hidden" alt="">
      <label class="f" style="flex:1">Profile picture<input id="setupAvatarFile" type="file" accept="image/*"></label></div>
    <div class="err"></div>
    <button class="btn primary" type="submit">Continue</button>
    <button class="btn" type="button" id="setupSkipBtn">Skip picture</button>
  </form></div>`;
}

// v118: quick guest profile - display name + ZIP only, username auto.
export function guestSetupFormHtml(){
  return `<div class="wrap" style="padding-top:30px">
  <h1>Continue as guest</h1>
  <p class="muted small">Guests can browse, and buy or receive services with cash or Trade. Selling, posting and card payments need a free account - you can create one anytime in the Me tab and keep your deals.</p>
  <form class="card stack" data-form="guest-setup" novalidate>
    <label class="f">Display name<input name="display_name" maxlength="40" required></label>
    <label class="f">ZIP<input name="zip" maxlength="10" inputmode="numeric" placeholder="ZIP"></label>
    <label class="row small"><input type="checkbox" name="tos" required> <span>I am at least 18 years old and I agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a></span></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Continue as guest</button>
    <button class="btn" type="button" id="guestSetupSignInBtn">Already have an account? Sign in</button>
  </form></div>`;
}

export function wireGuestSetupForm(root, userId, onSaved){
  const form = root.querySelector('form[data-form=guest-setup]');
  if(!form) return;
  const signInBtn = root.querySelector('#guestSetupSignInBtn');
  if(signInBtn) signInBtn.addEventListener('click', async ()=>{
    busy(signInBtn);
    await supabase.auth.signOut();
    window.location.reload();
  });
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!d.tos) throw new Error('You must confirm you are at least 18 and agree to the Terms of Service.');
      const name = (d.display_name||'').trim();
      if(!name) throw new Error('Add a display name.');
      const blocked = checkFields([name]);
      if(blocked) throw new Error(blocked);
      const zip=(d.zip||'').trim();
      const geo=zip?await geocodePlace(zip):null;
      let lastErr=null;
      for(let attempt=0; attempt<5; attempt++){
        const username = 'guest-' + Math.random().toString(36).slice(2,8);
        const {error} = await supabase.from('profiles').insert({
          id:userId, username, display_name:name, is_guest:true,
          show_pin:false, hide_contact:true,
          ...(geo?{lat:geo.lat,lng:geo.lng}:{})
        });
        if(!error){ onSaved(); return; }
        lastErr = error;
        if(/is_guest|column/i.test(error.message||''))
          throw new Error('Guest mode is not switched on yet. Site owner: run schema-update-v118.txt in Supabase first.');
        if(!/duplicate|unique/i.test(error.message||'')) throw error;
      }
      throw lastErr || new Error('Could not set up your guest profile.');
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message || 'Could not set up your guest profile.'; }
  });
}

export function profileEditHtml(p){
  return `<div class="wrap">
  <details open><summary style="font-size:1.25em;font-weight:700;cursor:pointer;margin:14px 0 8px">My profile ${p.is_guest?guestBadgeHtml:''}</summary>
  ${p.is_guest?`<div class="card stack">
    <b>You're browsing as a guest</b>
    <span class="small muted">Your guest profile lives on this device. Create a free account to sell, post, hire, apply, provide services and pay by card - your deals and ratings come with you. Signing out as a guest loses access to this guest profile.</span>
    <form class="stack" data-form="guest-upgrade" novalidate>
      <label class="f">Email<input name="email" type="email" required autocomplete="email"></label>
      <label class="f">Password<input name="password" type="password" required minlength="6" autocomplete="new-password"></label>
      <label class="f">Confirm password<input name="password2" type="password" required minlength="6" autocomplete="new-password"></label>
      <label class="row small"><input type="checkbox" name="tos" required> <span>I am at least 18 years old and I agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a></span></label>
      <div class="err"></div>
      <button class="btn primary" type="submit">Create my account</button>
    </form>
  </div>`:''}
  <form class="card stack" data-form="profile-edit" novalidate>
    <div class="row"><img class="avatar" id="avatarPreview" style="width:64px;height:64px" src="${esc(p.avatar_url||'')}" onerror="this.style.visibility='hidden'">
      <label class="f" style="flex:1">Profile picture<input id="avatarFile" type="file" accept="image/*"></label></div>
    <div id="avatarCrop" class="stack" style="display:none;align-items:center;gap:6px">
      <canvas id="avatarCanvas" width="240" height="240" style="width:240px;height:240px;border-radius:50%;touch-action:none;cursor:grab;background:var(--surface2)"></canvas>
      <span class="small muted">Pinch to zoom, drag to position it.</span>
      <button class="btn primary" type="button" id="avatarConfirm">Confirm picture</button>
    </div>
    <label class="f">Display name<input name="display_name" maxlength="40" required value="${esc(p.display_name)}"></label>
    <label class="f">Username<input name="username" maxlength="20" required value="${esc(p.username)}"></label>
    <label class="f">About me<textarea name="about" maxlength="400">${esc(p.about||'')}</textarea></label>
    <label class="f">Phone<input name="phone" value="${esc(p.phone||'')}"></label>
    <label class="f">Contact email<input name="contact_email" type="email" value="${esc(p.contact_email||'')}"></label>
    <label class="f">Street address <span class="small muted">(private — shared only if you choose)</span><input name="address" maxlength="160" value="${esc(p.address||'')}"></label>
    <div class="row" style="gap:6px"><label class="f" style="flex:1">City<input name="city" maxlength="60" value="${esc(p.city||'')}"></label><label class="f" style="width:90px">State<input name="state" maxlength="20" value="${esc(p.state||'')}"></label><label class="f" style="width:110px">ZIP<input name="zip" maxlength="10" inputmode="numeric"></label></div>
    <label class="row small"><input type="checkbox" name="hide_contact" ${p.hide_contact===false?'':'checked'}> Hide contact info</label>
    <label class="row small"><input type="checkbox" id="hidePin" ${p.show_pin?'':'checked'}> Hide pin</label>
    ${p.is_guest?'':`<label class="row small"><input type="checkbox" name="delivery_driver" ${p.delivery_driver?'checked':''}> Deliver</label>
`}
    <div class="err"></div>
    <button class="btn primary" type="submit">Save profile</button>
  </form>
  <div class="row" style="gap:14px;align-items:center;margin:2px 0 12px">
    <button class="btn danger" id="signOutBtn">${p.is_guest?'Leave guest mode':'Sign out'}</button>
    ${holidayToggleHtml()}
  </div>
  </details>
  </div>`;
}

export function servicesHtml(p){
  if(p.is_guest) return '';
  return `<details>
      <summary style="font-size:1.25em;font-weight:700;cursor:pointer">Services</summary>
      <div class="stack" style="gap:8px;margin-top:8px">
        <div id="professionsEditor" class="stack" style="gap:10px" data-initial="${esc(JSON.stringify(p.professions||[]))}"></div>
        <button class="btn sm" type="button" id="addProfessionBtn">+ Add profession</button>
        <div class="pay-checks small">
          <label class="row"><input type="checkbox" id="acceptCashapp" ${p.accept_cashapp?'checked':''}> Accept Cash App</label>
          <label class="row"><input type="checkbox" id="acceptVenmo" ${p.accept_venmo?'checked':''}> Accept Venmo</label>
          <label class="row"><input type="checkbox" id="acceptZelle" ${p.accept_zelle?'checked':''}> Accept Zelle</label>
        </div>
        <button class="btn primary" type="button" id="saveServicesBtn">Save services</button>
      </div>
    </details>`;
}

async function uploadAvatar(userId, file){
  const ext = file.type === 'image/png' ? 'png' : 'jpg';
  const path = `${userId}/avatar.${ext}`;
  const {error} = await supabase.storage.from('avatars').upload(path, file, {upsert:true});
  if(error) throw error;
  const {data} = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}


// Professions editor: up to 10 professions, each with up to 15
// licenses/certifications and up to 50 services.
function professionBlock(prof={}, open=false){
  const creds=(prof.credentials||[]).map(c=>`<div class="row" style="gap:6px"><input data-cred maxlength="80" placeholder="License / certification" value="${esc(c.name||c||'')}" style="flex:1"><button class="btn sm danger" type="button" data-remove>✕</button></div>`).join('');
  const svcs=(prof.services||[]).map(sv=>serviceBlock(sv)).join('');
  return `<details class="card" data-profession${open?' open':''}>
    <summary style="font-weight:700;cursor:pointer" data-prof-summary>${esc(prof.profession||'New profession')}</summary>
    <div class="stack" style="gap:8px;margin-top:8px">
      <div class="row" style="gap:6px"><input data-prof-name maxlength="60" placeholder="Profession" value="${esc(prof.profession||'')}" style="flex:1"><button class="btn sm danger" type="button" data-remove-prof>✕</button></div>
      <details>
        <summary style="font-weight:700;cursor:pointer">Licenses / certifications</summary>
        <div class="stack" style="gap:6px;margin-top:8px">
          <div class="stack" data-creds style="gap:6px">${creds}</div>
          <button class="btn sm" type="button" data-add-cred>+ Add license/certification</button>
        </div>
      </details>
      <details>
        <summary style="font-weight:700;cursor:pointer">Services</summary>
        <div class="stack" style="gap:8px;margin-top:8px">
          <div class="stack" data-services style="gap:8px">${svcs}</div>
          <button class="btn sm" type="button" data-add-service>+ Add service</button>
        </div>
      </details>
    </div>
  </details>`;
}
function serviceBlock(sv={}, open=false){
  return `<details class="card" data-service${open?' open':''}>
    <summary style="font-weight:700;cursor:pointer" data-sv-summary>${esc(sv.name||'New service')}</summary>
    <div class="stack" style="gap:6px;margin-top:8px">
      <div class="row" style="gap:6px"><input data-sv-name maxlength="80" placeholder="Service name" value="${esc(sv.name||'')}" style="flex:1"><button class="btn sm danger" type="button" data-remove>✕</button></div>
      <div class="row" style="gap:6px">
        <input data-sv-price data-money type="text" inputmode="decimal" placeholder="Price $0.00" value="${sv.price!=null?esc(fmtMoney(sv.price)):''}" style="flex:1">
        <input data-sv-price-max data-money type="text" inputmode="decimal" placeholder="Up to $0.00 (range)" value="${sv.price_max!=null?esc(fmtMoney(sv.price_max)):''}" style="flex:1">
      </div>
      <textarea data-sv-desc maxlength="300" placeholder="Description">${esc(sv.description||'')}</textarea>
      <div class="row small" style="gap:12px;flex-wrap:wrap">
        <label class="row"><input type="checkbox" data-sv-negotiable ${sv.negotiable?'checked':''}> Negotiable</label>
        <label class="row"><input type="checkbox" data-sv-cash ${sv.cash?'checked':''}> Accept cash</label>
        <label class="row"><input type="checkbox" data-sv-barter ${sv.barter?'checked':''}> Accept trade</label>
      </div>
    </div>
  </details>`;
}
function wireProfessionsEditor(root){
  const box=root.querySelector('#professionsEditor'); if(!box) return;
  let initial=[]; try{ initial=JSON.parse(box.dataset.initial||'[]'); }catch(e){}
  box.innerHTML=initial.map(prof=>professionBlock(prof)).join(''); wireMoneyInputs(box);
  const addBtn=root.querySelector('#addProfessionBtn');
  const refresh=()=>{ addBtn.disabled=box.querySelectorAll('[data-profession]').length>=10; };
  addBtn.onclick=()=>{ if(box.querySelectorAll('[data-profession]').length<10){ box.insertAdjacentHTML('beforeend',professionBlock({},true)); wireMoneyInputs(box); refresh(); } };
  box.addEventListener('click',e=>{
    const prof=e.target.closest('[data-profession]');
    if(e.target.closest('[data-remove-prof]')){ prof.remove(); refresh(); return; }
    if(e.target.closest('[data-remove]')){ (e.target.closest('[data-service]')||e.target.closest('.row')).remove(); return; }
    if(e.target.closest('[data-add-cred]')){
      const c=prof.querySelector('[data-creds]');
      if(c.querySelectorAll('[data-cred]').length<15) c.insertAdjacentHTML('beforeend',`<div class="row" style="gap:6px"><input data-cred maxlength="80" placeholder="License / certification" style="flex:1"><button class="btn sm danger" type="button" data-remove>✕</button></div>`);
      return;
    }
    if(e.target.closest('[data-add-service]')){
      const c=prof.querySelector('[data-services]');
      if(c.querySelectorAll('[data-service]').length<50){ c.insertAdjacentHTML('beforeend',serviceBlock({},true)); wireMoneyInputs(c); }
    }
  });
  box.addEventListener('input',e=>{
    if(e.target.matches('[data-prof-name]')){
      const sum=e.target.closest('[data-profession]').querySelector('[data-prof-summary]');
      if(sum) sum.textContent=e.target.value.trim()||'New profession';
    }
    if(e.target.matches('[data-sv-name]')){
      const sum=e.target.closest('[data-service]').querySelector('[data-sv-summary]');
      if(sum) sum.textContent=e.target.value.trim()||'New service';
    }
  });
  refresh();
}
function collectProfessions(root){
  return [...root.querySelectorAll('[data-profession]')].slice(0,10).map(prof=>({
    profession:prof.querySelector('[data-prof-name]').value.trim(),
    credentials:[...prof.querySelectorAll('[data-cred]')].slice(0,15).map(i=>({name:i.value.trim()})).filter(c=>c.name),
    services:[...prof.querySelectorAll('[data-service]')].slice(0,50).map(sv=>{
      const price=parseMoney(sv.querySelector('[data-sv-price]').value);
      const priceMax=parseMoney(sv.querySelector('[data-sv-price-max]').value);
      return {
        name:sv.querySelector('[data-sv-name]').value.trim(),
        price:isNaN(price)?null:price,
        price_max:isNaN(priceMax)?null:priceMax,
        description:sv.querySelector('[data-sv-desc]').value.trim(),
        negotiable:sv.querySelector('[data-sv-negotiable]').checked,
        cash:sv.querySelector('[data-sv-cash]').checked,
        barter:sv.querySelector('[data-sv-barter]').checked
      };
    }).filter(sv=>sv.name)
  })).filter(p=>p.profession);
}


async function geocodePlace(q){
  if(!q) return null;
  try{
    const res=await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+encodeURIComponent(q));
    const hits=await res.json();
    if(hits.length) return {lat:parseFloat(hits[0].lat), lng:parseFloat(hits[0].lon)};
  }catch(e){}
  return null;
}
export function wireSetupForm(root, userId, onSaved){
  const form = root.querySelector('form[data-form=setup]');
  const fileInput = root.querySelector('#setupAvatarFile');
  const preview = root.querySelector('#setupAvatarPreview');
  if(fileInput) fileInput.addEventListener('change', ()=>{
    const file = fileInput.files[0];
    if(file && preview){ preview.src = URL.createObjectURL(file); preview.style.visibility='visible'; }
  });
  const skipBtn = root.querySelector('#setupSkipBtn');
  if(skipBtn) skipBtn.addEventListener('click', ()=>{
    form.dataset.skipPicture = '1';
    form.requestSubmit();
  });
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err');
    errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(!/^[A-Za-z0-9_]{3,20}$/.test(d.username)) throw new Error('Usernames use 3-20 letters, numbers or underscores.');
      const blockedSetup = checkFields([d.username, d.display_name]);
      if(blockedSetup) throw new Error(blockedSetup);
      const zip=(d.zip||'').trim();
      const geo=zip?await geocodePlace(zip):null;
      const {error} = await supabase.from('profiles').insert({
        id:userId, username:d.username, display_name:d.display_name,
        ...(geo?{lat:geo.lat,lng:geo.lng}:{})
      });
      if(error){
        // Profile may already exist (setup shown in error) — if so, just
        // reload into the app instead of trapping them on this form.
        const {data:existing} = await supabase.from('profiles').select('id').eq('id', userId).maybeSingle();
        if(existing){ onSaved(); return; }
        throw error;
      }
      const file = (form.dataset.skipPicture==='1' || !fileInput) ? null : fileInput.files[0];
      if(file){
        try{
          const url = await uploadAvatar(userId, file) + '?v=' + Date.now();
          await supabase.from('profiles').update({avatar_url:url}).eq('id', userId);
        }catch(picErr){ /* picture is optional — never block account setup */ }
      }
      onSaved();
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message || 'Could not save your profile.'; }
  });
}

export function wireProfileEdit(root, userId, onSaved, onSignOut){
  wireHolidayToggle(root);
  const upgradeForm = root.querySelector('form[data-form=guest-upgrade]');
  if(upgradeForm) upgradeForm.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = upgradeForm.querySelector('.err'); errBox.textContent='';
    const d = Object.fromEntries(new FormData(upgradeForm).entries());
    const btn = upgradeForm.querySelector('button[type=submit]'); busy(btn);
    try{
      if(!d.tos) throw new Error('You must confirm you are at least 18 and agree to the Terms of Service.');
      if(d.password !== d.password2) throw new Error('Passwords do not match.');
      const email = (d.email||'').trim();
      // Link email+password onto the anonymous user so the profile,
      // deals and ratings stay attached to the same account.
      let {error} = await supabase.auth.updateUser({email, password:d.password});
      if(error){
        const retry = await supabase.auth.updateUser({email});
        if(retry.error) throw retry.error;
        const pw = await supabase.auth.updateUser({password:d.password});
        if(pw.error) console.warn('Password set deferred:', pw.error.message);
      }
      // If email confirmation is off this flips right away; if it is on,
      // app.js flips is_guest off on the first load after confirming.
      await supabase.from('profiles').update({is_guest:false}).eq('id', userId);
      errBox.style.color = 'inherit';
      errBox.textContent = 'Almost done - check your email to confirm, then sign in with your new email and password. Your guest deals and ratings come with you.';
      busy(btn,false);
      setTimeout(()=>onSaved(), 2500);
    }catch(err){ busy(btn,false); errBox.textContent = err.message || 'Could not create your account.'; }
  });
  wireProfessionsEditor(root);
  supabase.from('profiles').select('accept_cashapp,accept_venmo,accept_zelle').eq('id', userId).maybeSingle()
    .then(({data})=>{ if(!data) return;
      const set=(id,v)=>{ const el=root.querySelector(id); if(el) el.checked=!!v; };
      set('#acceptCashapp',data.accept_cashapp); set('#acceptVenmo',data.accept_venmo); set('#acceptZelle',data.accept_zelle);
    });
  const saveSvcBtn=root.querySelector('#saveServicesBtn');
  if(saveSvcBtn) saveSvcBtn.addEventListener('click',()=>{
    const f=root.querySelector('form[data-form=profile-edit]');
    if(f) f.requestSubmit();
  });
  const form = root.querySelector('form[data-form=profile-edit]');
  // Avatar cropper: drag to position, slider to zoom, exports a square.
  let croppedAvatar = null;
  const avatarInput = root.querySelector('#avatarFile');
  if(avatarInput) avatarInput.addEventListener('change', ()=>{
    const file = avatarInput.files[0];
    if(!file) return;
    const img = new Image();
    img.onload = ()=>{
      const box = root.querySelector('#avatarCrop');
      const canvas = root.querySelector('#avatarCanvas');
      box.style.display = 'flex';
      let scale = Math.max(240/img.width, 240/img.height);
      let ox = (240 - img.width*scale)/2, oy = (240 - img.height*scale)/2;
      const draw = ()=>{
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0,0,240,240);
        ctx.drawImage(img, ox, oy, img.width*scale, img.height*scale);
        canvas.toBlob(b=>{ croppedAvatar = b; }, 'image/jpeg', .9);
        const prev = root.querySelector('#avatarPreview');
        if(prev){ prev.src = canvas.toDataURL('image/jpeg', .9); prev.style.visibility='visible'; }
      };
      const baseScale = Math.max(240/img.width, 240/img.height);
      const pointers = new Map();
      let pinchDist = null, drag = null;
      canvas.onpointerdown = e=>{
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
        if(pointers.size === 1) drag = {x:e.clientX, y:e.clientY, ox, oy};
        if(pointers.size === 2){
          const [a,b] = [...pointers.values()];
          pinchDist = Math.hypot(a.x-b.x, a.y-b.y);
          drag = null;
        }
      };
      canvas.onpointermove = e=>{
        if(!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
        if(pointers.size === 2 && pinchDist){
          const [a,b] = [...pointers.values()];
          const d = Math.hypot(a.x-b.x, a.y-b.y);
          const cx = (120-ox)/scale, cy = (120-oy)/scale;
          scale = Math.min(baseScale*4, Math.max(baseScale, scale * (d/pinchDist)));
          ox = 120 - cx*scale; oy = 120 - cy*scale;
          pinchDist = d;
          draw();
        } else if(drag){
          ox = drag.ox + (e.clientX-drag.x); oy = drag.oy + (e.clientY-drag.y); draw();
        }
      };
      const endPointer = e=>{ pointers.delete(e.pointerId); pinchDist = null; drag = null; };
      canvas.onpointerup = endPointer;
      canvas.onpointercancel = endPointer;
      root.querySelector('#avatarConfirm').onclick = ()=>{ box.style.display = 'none'; };
      draw();
    };
    img.src = URL.createObjectURL(file);
  });
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err');
    errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      const professions = root.querySelector('#professionsEditor') ? collectProfessions(root) : [];
      const blocked = checkFields([d.display_name, d.username, d.about, JSON.stringify(professions)]);
      if(blocked) throw new Error(blocked);
      const patch = {
        display_name:(d.display_name||'').trim(), username:(d.username||'').trim(),
        about:(d.about||'').trim(), phone:(d.phone||'').trim(), contact_email:(d.contact_email||'').trim(),
        address:(d.address||'').trim(), city:(d.city||'').trim()||null, state:(d.state||'').trim()||null,
        professions, price_from: null,
        delivery_driver: !!d.delivery_driver, hide_contact: !!d.hide_contact,
        accept_cashapp: !!root.querySelector('#acceptCashapp')?.checked,
        accept_venmo: !!root.querySelector('#acceptVenmo')?.checked,
        accept_zelle: !!root.querySelector('#acceptZelle')?.checked,
        show_pin: !root.querySelector('#hidePin').checked
      };
      const place=[d.zip,d.city,d.state].filter(Boolean).join(' ').trim();
      const fileInput = root.querySelector('#avatarFile');
      const avatarFile = croppedAvatar || (fileInput && fileInput.files[0]) || null;
      const [geo, avatarUrl] = await Promise.all([
        place ? geocodePlace(place) : Promise.resolve(null),
        avatarFile ? uploadAvatar(userId, avatarFile) : Promise.resolve(null)
      ]);
      if(geo){ patch.lat=geo.lat; patch.lng=geo.lng; }
      if(avatarUrl) patch.avatar_url = avatarUrl + '?v=' + Date.now();
      const {error} = await supabase.from('profiles').update(patch).eq('id', userId);
      if(error) throw error;
      onSaved();
    }catch(err){ busy(submitBtn,false); errBox.textContent = err.message || 'Could not save.'; }
  });
  root.querySelector('#signOutBtn').addEventListener('click', async e=>{
    busy(e.currentTarget);
    await supabase.auth.signOut();
    onSignOut();
  });
}
