import { supabase } from './supabaseClient.js';

export const dotsHtml = '<span class="dots" role="status" aria-label="Loading"><span></span><span></span><span></span></span>';
export const loadingHtml = '<p class="muted small">' + dotsHtml + '</p>';
// Put a button into the three-gray-dots waiting state (disabled), or restore it.
export function busy(btn, on=true){
  if(!btn) return;
  if(on){
    if(btn.dataset.busy) return;
    btn.dataset.busy='1'; btn.dataset.label=btn.innerHTML;
    btn.disabled=true; btn.innerHTML=dotsHtml; btn.setAttribute('aria-busy','true');
  }else{
    btn.disabled=false;
    if(btn.dataset.label!=null) btn.innerHTML=btn.dataset.label;
    delete btn.dataset.busy; delete btn.dataset.label; btn.removeAttribute('aria-busy');
  }
}
// v118 guest mode: temporary anonymous account. Guests browse and can
// buy / receive services with cash or Trade; selling, posting, hiring,
// applying, providing services and card payments need a real account.
export const guestBadgeHtml = '<span class="pill">Guest</span>';
export function promptCreateAccount(action){
  const overlay = document.createElement('div');
  overlay.className = 'ad-gate-overlay';
  overlay.innerHTML = `<div class="ad-gate-card" style="text-align:left">
    <h2 style="margin-top:0">Create an account</h2>
    <p>Guests can browse, and buy or receive services with cash or Trade. To ${esc(action)}, create a free account in the Me tab - your guest deals and ratings come with you.</p>
    <button class="btn primary" data-close>Got it</button></div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('[data-close]').onclick = ()=>overlay.remove();
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
}
// Wire any [data-guest-block="action"] buttons to the create-account prompt.
export function wireGuestBlocks(root){
  root.querySelectorAll('[data-guest-block]').forEach(b=>{
    if(b.dataset.guestWired) return; b.dataset.guestWired='1';
    b.addEventListener('click', e=>{ e.preventDefault(); e.stopPropagation(); promptCreateAccount(b.dataset.guestBlock); });
  });
}

export function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

export async function getSession(){
  const {data:{session}} = await supabase.auth.getSession();
  return session;
}

export async function getMyProfile(userId){
  // Preferred: server function that returns only YOUR full profile
  // (including private address / exact pin / contact details).
  // Other members' private fields are not readable at all.
  const rpc = await supabase.rpc('get_my_profile');
  if(!rpc.error){
    const row = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    // Safety: never hand back another account's profile.
    if(row && row.id !== userId) return null;
    return row || null;
  }
  // Fallback until the safety SQL update has been run in Supabase.
  const {data, error} = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
  if(error) throw error;
  return data;
}

export function authGateHtml(mode, errorMsg){
  const isSignin = mode==='signin';
  const isSignup = mode==='signup';
  const isForgot = mode==='forgot';
  const isReset = mode==='reset';
  const title = isSignin?'Sign in':isSignup?'Create your account':isForgot?'Reset your password':'Set a new password';
  return `<div class="wrap" style="padding-top:18px">
  <div class="stack" style="gap:2px;margin-bottom:12px">
    <div class="brandbar hero"><div class="logo-mark big" role="img" aria-label="Tightknit Exchange logo"></div><div><div class="brand" style="font-size:clamp(1.4rem,7vw,2.3rem);line-height:1.1">Tightknit <i>Exchange</i></div>
    <h1 style="font-size:.95rem;font-weight:800;letter-spacing:-.01em;margin:2px 0 0">Stronger <i style="color:var(--accent)">stitched together.</i></h1></div></div>
    <p class="small muted authtext" style="margin-top:6px">Tightknit Exchange puts your neighborhood's bakers, farmers, plumbers and fix-it neighbors on one map.</p>
  </div>
  <form class="card stack" data-form="${mode}" novalidate>
    <h2>${title}</h2>
    ${isSignin?`<p class="small muted">Welcome back — enter your email and password.</p>`:''}
    ${isSignup?`<p class="small muted">Join your neighborhood on Tightknit Exchange.</p>`:''}
    ${isForgot?`<p class="small muted">We'll email you a link to reset your password.</p>`:''}
    ${isReset?`<p class="small muted">Choose a new password for your account.</p>`:''}
    ${(isSignin||isSignup)?`<label class="f">Email<input name="email" type="email" required autocomplete="email"></label>`:''}
    ${isForgot?`<label class="f">Email<input name="email" type="email" required autocomplete="email"></label>`:''}
    ${(isSignin||isSignup||isReset)?`<label class="f">${isReset?'New password':'Password'}<input name="password" type="password" required minlength="6" autocomplete="${isSignin?'current-password':'new-password'}"></label>`:''}
    ${(isSignup||isReset)?`<label class="f">Confirm password<input name="password2" type="password" required minlength="6" autocomplete="new-password"></label>`:''}
    ${isSignup?`<label class="row small"><input type="checkbox" name="tos" required> <span>I am at least 18 years old and I agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a></span></label>`:''}
    ${(isSignin||isSignup||isReset)?`<label class="row small"><input type="checkbox" id="showPw"> Show password</label>`:''}
    <div class="err">${errorMsg?esc(errorMsg):''}</div>
    <button class="btn primary" type="submit">${title}</button>
  </form>
  ${isSignin?`<p class="small muted center">Don't have an account? <button type="button" class="link-btn" data-nav="signup">Sign up</button></p>
    <p class="small muted center"><button type="button" class="link-btn" data-nav="forgot">Forgot password?</button></p>
    <div class="card stack" style="text-align:center">
      <button class="btn" type="button" id="guestBtn">Continue as guest</button>
      <span class="small muted">Browse the neighborhood. Buy with cash or Trade - no account needed.</span>
      <div class="err" id="guestErr"></div>
    </div>`:''}
  ${isSignup?`<p class="small muted center">Already have an account? <button type="button" class="link-btn" data-nav="signin">Sign in</button></p>`:''}
  ${isForgot?`<p class="small muted center"><button type="button" class="link-btn" data-nav="signin">Back to sign in</button></p>`:''}
  <p class="small muted center" style="margin-top:18px"><a href="/about.html">About</a> · <a href="/privacy.html">Privacy Policy</a> · <a href="/terms.html">Terms of Service</a> · <a href="/contact.html">Contact</a></p>
  </div>`;
}

export function wireAuthForm(root, onDone){
  root.querySelectorAll('[data-nav]').forEach(b=>{
    b.addEventListener('click', ()=> onDone({navigate:b.dataset.nav}));
  });
  const showPw = root.querySelector('#showPw');
  if(showPw) showPw.addEventListener('change', e=>{
    root.querySelectorAll('input[name=password],input[name=password2]').forEach(i=>{i.type = e.target.checked?'text':'password'});
  });
  const guestBtn = root.querySelector('#guestBtn');
  if(guestBtn) guestBtn.addEventListener('click', async ()=>{
    busy(guestBtn);
    const errBox = root.querySelector('#guestErr');
    if(errBox) errBox.textContent = '';
    try{
      const {error} = await supabase.auth.signInAnonymously();
      if(error) throw error;
      onDone({refresh:true});
    }catch(err){
      busy(guestBtn,false);
      const msg = (err && err.message) || '';
      if(errBox) errBox.textContent = /anonymous|disabled|not enabled/i.test(msg)
        ? 'Guest mode is not switched on yet. Site owner: enable anonymous sign-ins in Supabase (Authentication settings), then try again. Normal sign-in above still works.'
        : (msg || 'Could not continue as guest.');
    }
  });
  const form = root.querySelector('form[data-form]');
  if(!form) return;
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const errBox = form.querySelector('.err');
    errBox.textContent='';
    const kind = form.dataset.form;
    const d = Object.fromEntries(new FormData(form).entries());
    const submitBtn = form.querySelector('button[type=submit]'); busy(submitBtn);
    try{
      if(kind==='signin'){
        const {error} = await supabase.auth.signInWithPassword({email:(d.email||'').trim(), password:d.password});
        if(error) throw error;
        onDone({refresh:true});
      }else if(kind==='signup'){
        if(!d.tos) throw new Error('You must confirm you are at least 18 and agree to the Terms of Service.');
        if(d.password !== d.password2) throw new Error('Passwords do not match.');
        const {error} = await supabase.auth.signUp({email:(d.email||'').trim(), password:d.password});
        if(error) throw error;
        onDone({refresh:true, message:'Check your email to confirm your account, then sign in.'});
      }else if(kind==='forgot'){
        // No "#reset" here on purpose: Supabase appends its own #access_token=...
        // fragment to this URL after verifying the email link, and a URL can only
        // have one "#" — adding our own produced "#reset#access_token=..." which
        // silently corrupted the very first field and broke session creation.
        const redirectTo = window.location.origin + window.location.pathname;
        const {error} = await supabase.auth.resetPasswordForEmail((d.email||'').trim(), {redirectTo});
        if(error) throw error;
        onDone({navigate:'signin', message:'Check your email for a reset link.'});
      }else if(kind==='reset'){
        if(d.password !== d.password2) throw new Error('Passwords do not match.');
        const {error} = await supabase.auth.updateUser({password:d.password});
        if(error) throw error;
        onDone({refresh:true, navigate:'signin', message:'Password updated. You are signed in.'});
      }
    }catch(err){
      busy(submitBtn,false);
      errBox.textContent = err.message || 'Something went wrong.';
    }
  });
}
