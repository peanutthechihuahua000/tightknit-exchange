import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { checkFields } from './moderation.js';

export function setupFormHtml(){
  return `<div class="wrap" style="padding-top:30px">
  <h1>Set up your profile</h1>
  <p class="muted small">This is what neighbors will see. You can change it anytime.</p>
  <form class="card stack" data-form="setup" novalidate>
    <label class="f">Username <span class="muted small">(letters, numbers, underscores)</span><input name="username" maxlength="20" required pattern="[A-Za-z0-9_]{3,20}"></label>
    <label class="f">Display name<input name="display_name" maxlength="40" required></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Continue</button>
  </form></div>`;
}

export function profileEditHtml(p){
  return `<div class="wrap">
  <h1>My profile</h1>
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
    <label class="f">Street address <span class="small muted">(private — only used if you share it for an agreed meetup)</span><input name="address" maxlength="160" value="${esc(p.address||'')}"></label>
    <label class="f">Professions or services you offer <span class="muted small">(comma-separated — e.g. "Plumbing, Tutoring". Leave blank if you're just here as a neighbor)</span><input name="professions" maxlength="200" value="${esc((p.professions||[]).map(x=>x.profession).join(', '))}"></label>
    <label class="f">Starting price for your services <span class="muted small">($, optional — lets neighbors filter the map by price)</span><input name="price_from" type="number" min="0" step="1" placeholder="e.g. 20" value="${p.price_from!=null?esc(String(p.price_from)):''}"></label>
    <label class="row small"><input type="checkbox" name="delivery_driver" ${p.delivery_driver?'checked':''}> I want to deliver for neighbors</label>
    <label class="row small"><input type="checkbox" id="showPin" ${p.show_pin?'checked':''}> Show my pin on the map <span class="muted">(your exact address is never shown — only an approximate pin)</span></label>
    <div class="err"></div>
    <button class="btn primary" type="submit">Save profile</button>
  </form>
  <button class="btn danger" id="signOutBtn" style="margin-top:14px">Sign out</button>
  </div>`;
}

async function uploadAvatar(userId, file){
  const ext = file.type === 'image/png' ? 'png' : 'jpg';
  const path = `${userId}/avatar.${ext}`;
  const {error} = await supabase.storage.from('avatars').upload(path, file, {upsert:true});
  if(error) throw error;
  const {data} = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}

export function wireSetupForm(root, userId, onSaved){
  const form = root.querySelector('form[data-form=setup]');
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err');
    errBox.textContent='';
    const d = Object.fromEntries(new FormData(form).entries());
    try{
      if(!/^[A-Za-z0-9_]{3,20}$/.test(d.username)) throw new Error('Usernames use 3-20 letters, numbers or underscores.');
      const blockedSetup = checkFields([d.username, d.display_name]);
      if(blockedSetup) throw new Error(blockedSetup);
      const {error} = await supabase.from('profiles').insert({
        id:userId, username:d.username, display_name:d.display_name
      });
      if(error) throw error;
      onSaved();
    }catch(err){ errBox.textContent = err.message || 'Could not save your profile.'; }
  });
}

export function wireProfileEdit(root, userId, onSaved, onSignOut){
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
    try{
      const blocked = checkFields([d.display_name, d.username, d.about, d.professions]);
      if(blocked) throw new Error(blocked);
      const patch = {
        display_name:(d.display_name||'').trim(), username:(d.username||'').trim(),
        about:(d.about||'').trim(), phone:(d.phone||'').trim(), contact_email:(d.contact_email||'').trim(),
        address:(d.address||'').trim(),
        professions:(d.professions||'').split(',').map(s=>s.trim()).filter(Boolean).map(profession=>({profession})),
        price_from: (d.price_from===''||d.price_from==null) ? null : Number(d.price_from),
        delivery_driver: !!d.delivery_driver,
        show_pin: !!root.querySelector('#showPin').checked
      };
      const fileInput = root.querySelector('#avatarFile');
      if(croppedAvatar){
        patch.avatar_url = await uploadAvatar(userId, croppedAvatar) + '?v=' + Date.now();
      } else if(fileInput && fileInput.files[0]){
        patch.avatar_url = await uploadAvatar(userId, fileInput.files[0]) + '?v=' + Date.now();
      }
      const {error} = await supabase.from('profiles').update(patch).eq('id', userId);
      if(error) throw error;
      onSaved();
    }catch(err){ errBox.textContent = err.message || 'Could not save.'; }
  });
  root.querySelector('#signOutBtn').addEventListener('click', async ()=>{
    await supabase.auth.signOut();
    onSignOut();
  });
}
