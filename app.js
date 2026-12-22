import { supabase } from './supabaseClient.js';
import { getSession, getMyProfile, authGateHtml, wireAuthForm, dotsHtml, wireGuestBlocks } from './auth.js';
import { setupFormHtml, guestSetupFormHtml, profileEditHtml, servicesHtml, wireSetupForm, wireGuestSetupForm, wireProfileEdit } from './profile.js';
import { mapViewHtml, initMap } from './map.js';
import { marketViewHtml, renderListings, newListingFormHtml, wireNewListingForm, wireListingActions } from './market.js';
import { boardViewHtml, renderPosts, wireBoardForm, wireBoardActions } from './board.js';
import { alertsViewHtml, renderAlerts, newAlertFormHtml, wireNewAlertForm, wireAlertActions } from './alerts.js';
import { jobsViewHtml, renderJobs, newJobFormHtml, wireNewJobForm } from './jobs.js';
import { adBannerHtml, renderQueuedAds, showAdGate } from './ads.js';
import { adminPanelHtml, renderAdminPanel } from './admin.js';
import { myDealsHtml, renderMyDeals } from './deals.js';
import { pushHtml, wirePush } from './push.js';
import { applyHolidayTheme } from './holiday.js';
import { initTranslate, langPickerHtml, wireLangPicker, brandInLocalAlphabet } from './translate.js';

let session = null;
let profile = null;
let profileLoadSeq = 0; // guards against stale profile after account switch
let profileState = 'idle'; // idle | loading | ready | setup | error — setup only after confirmed no profile
let tab = 'map';
let subview = null; // 'new-listing' | 'new-alert' | 'new-job' | null
let missionOpen = false;
// Supabase's password-reset email redirects back with its own hash payload
// (#access_token=...&type=recovery&...), overwriting whatever hash we asked
// for in redirectTo — so we can't just check for an exact "#reset" match.
function isRecoveryUrl(){
  const h = window.location.hash || '';
  const s = window.location.search || '';
  return h.includes('type=recovery') || s.includes('type=recovery') || h === '#reset';
}
let authMode = isRecoveryUrl() ? 'reset' : 'signin';
let authError = '';
let toastTimer = null;

function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>{ t.hidden = true; }, 3500);
}

// Current Supabase projects send password-reset links as
// "?token_hash=...&type=recovery" (not the older "#access_token=..." hash
// fragment), and that query-param form is NOT auto-exchanged into a session
// by the client — it has to be verified explicitly, or updateUser() later
// fails with "Auth session missing!". Handle it ourselves, but keep the old
// hash-based flow working too (onAuthStateChange below) in case the project
// is configured the older way.
async function consumeRecoveryLink(){
  const params = new URLSearchParams(window.location.search);
  const tokenHash = params.get('token_hash') || params.get('token');
  const type = params.get('type');
  if(!tokenHash || type !== 'recovery') return;
  const {data, error} = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
  if(error){
    authMode = 'forgot';
    authError = 'That reset link has expired or was already used — request a new one below.';
  } else if(data && data.session){
    session = data.session;
    authMode = 'reset';
  }
  // Single-use token — strip it from the visible/bookmarkable address bar either way.
  if(window.history && window.history.replaceState){
    window.history.replaceState(null, '', window.location.pathname + (window.location.hash||''));
  }
}

function withTimeout(promise, ms, fallback){
  return Promise.race([promise, new Promise(res=>setTimeout(()=>res(fallback), ms))]);
}
async function boot(){
  render(); // never sit on the static Loading screen
  await withTimeout(consumeRecoveryLink(), 5000, null);
  if(!session) session = await withTimeout(getSession(), 8000, null);
  supabase.auth.onAuthStateChange((event, newSession)=>{
    session = newSession;
    // Supabase signs the visitor into a temporary recovery session so the
    // reset-password form can call updateUser(); that's not a real sign-in,
    // so force the reset screen regardless of what authMode was before.
    if(event === 'PASSWORD_RECOVERY') authMode = 'reset';
    loadProfileAndRender();
  });
  await loadProfileAndRender();
}

async function loadProfileAndRender(){
  const seq = ++profileLoadSeq;
  const userId = session ? session.user.id : null;
  // Account switched (or signed out): never show the previous
  // account's profile/admin panel while the new one loads.
  if(!profile || profile.id !== userId) profile = null;
  if(!userId){ profileState = 'idle'; if(seq === profileLoadSeq) render(); return; }
  if(profile){ profileState = 'ready'; render(); }
  else { profileState = 'loading'; render(); } // Loading, NOT setup, while we check
  // Retry before ever showing setup: a slow/failed profile fetch must not
  // look like "no profile yet" to someone who already has an account.
  // Setup shows only after the server confirms (twice) there is no row.
  let confirmedNull = 0;
  for(let attempt = 0; attempt < 4; attempt++){
    if(seq !== profileLoadSeq) return;
    try{
      const fresh = await withTimeout(getMyProfile(userId), 10000, '__timeout__');
      if(seq !== profileLoadSeq) return;
      if(fresh === '__timeout__') throw new Error('profile load timed out');
      if(fresh && fresh.id === userId){
        // Guest who created an account and confirmed their email:
        // flip the flag off (keeps profile, deals and ratings).
        if(fresh.is_guest && session && session.user && !session.user.is_anonymous && session.user.email){
          const up = await supabase.from('profiles').update({is_guest:false}).eq('id', userId);
          if(!up.error) fresh.is_guest = false;
        }
        profile = fresh; profileState = 'ready';
        if(seq === profileLoadSeq) render();
        return;
      }
      // Server answered: no profile row for this account.
      confirmedNull++;
      if(confirmedNull >= 2){
        profile = null; profileState = 'setup';
        if(seq === profileLoadSeq) render();
        return;
      }
    }catch(e){
      if(seq !== profileLoadSeq) return;
      // Error/timeout is not proof of no profile — keep retrying, and if
      // we already have this account's profile, just keep using it.
      if(profile && profile.id === userId){ profileState = 'ready'; return; }
    }
    await new Promise(res=>setTimeout(res, 700 * (attempt + 1)));
  }
  if(seq !== profileLoadSeq) return;
  if(profile && profile.id === userId){ profileState = 'ready'; render(); return; }
  profileState = 'error'; // offer Retry instead of wrongly showing setup
  render();
}

async function handleAuthDone(result){
  if(result.navigate){
    // Leaving the reset screen (password successfully changed) — clear the
    // recovery token out of the visible address bar, it's single-use and
    // already spent.
    if(authMode === 'reset' && result.navigate !== 'reset' && window.history && window.history.replaceState){
      window.history.replaceState(null, '', window.location.pathname);
    }
    authMode = result.navigate; authError = '';
  }
  if(result.message) toast(result.message);
  if(result.refresh){ await loadProfileAndRender(); return; }
  render();
}

function render(){
  initTranslate();
  const app = document.getElementById('app');
  // authMode === 'reset' wins even if a session exists: Supabase's recovery
  // link creates a real (if temporary) session so updateUser() has something
  // to act on, but the visitor must still see "set a new password," not be
  // dropped straight into the app as if they'd signed in normally.
  if(authMode === 'reset' || !session){
    app.innerHTML = authGateHtml(authMode, authError);
    wireAuthForm(app, handleAuthDone);
    brandInLocalAlphabet();
    applyHolidayTheme();
    return;
  }
  if(!profile){
    if(profileState === 'setup'){
      if(session.user.is_anonymous){
        app.innerHTML = guestSetupFormHtml();
        wireGuestSetupForm(app, session.user.id, async ()=>{ toast('Welcome, guest!'); await loadProfileAndRender(); });
      }else{
        app.innerHTML = setupFormHtml();
        wireSetupForm(app, session.user.id, async ()=>{ toast('Welcome to Tightknit Exchange!'); await loadProfileAndRender(); });
      }
    }else if(profileState === 'error'){
      app.innerHTML = `<div class="wrap" style="padding-top:30px"><div class="card stack">
        <p>Couldn't load your profile. Check your connection and try again.</p>
        <button class="btn primary" id="profileRetryBtn" type="button">Retry</button></div></div>`;
      const rb = app.querySelector('#profileRetryBtn');
      if(rb) rb.addEventListener('click', ()=>loadProfileAndRender());
    }else{
      app.innerHTML = `<div class="wrap" style="padding-top:30px"><p class="muted">${dotsHtml}</p></div>`;
    }
    applyHolidayTheme();
    return;
  }
  app.innerHTML = shellHtml();
  brandInLocalAlphabet();
  wireShell();
  applyHolidayTheme();
  renderTab();
  renderQueuedAds(app);
}

const NAV_ICONS = {
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
  market: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
  jobs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>',
  alerts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  board: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>',
  profile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="10" r="3"/><path d="M6.17 19.5a6 6 0 0 1 11.66 0"/></svg>'
};
const NAV_LABELS = { map:'Map', market:'Market', jobs:'Jobs', alerts:'Alerts', board:'Community', profile:'Me' };

function shellHtml(){
  return `<header class="top"><div class="wrap row between">
    <div class="brandbar notranslate"><div class="logo-mark" role="img" aria-label="Tightknit Exchange logo"></div><div class="brand">Tightknit <i>Exchange</i></div></div>
    ${langPickerHtml()}
  </div></header>
  ${adBannerHtml()}
  <div class="wrap" style="padding-top:12px"><div id="missionCard">${missionCardHtml()}</div></div>
  <main><div id="tabContent"></div></main>
  <nav class="tabs">
    ${Object.keys(NAV_LABELS).map(k=>`<button data-tab="${k}" class="${tab===k?'on':''}"><span class="nav-ic">${NAV_ICONS[k]}</span><span>${NAV_LABELS[k]}</span></button>`).join('')}
  </nav>`;
}

function missionCardHtml(){
  return `<div class="card missioncard">
    <button class="link-btn" data-act="toggle-mission" style="width:100%;text-align:left;display:flex;justify-content:space-between">
      <span>What is Tightknit Exchange?</span><span>${missionOpen?'▴':'▾'}</span>
    </button>
    ${missionOpen ? `<div class="small muted" style="margin-top:8px">
      <p>We believe strong communities are built by neighbors, not giant corporations. Our mission is to turn every neighborhood into a self-reliant, connected community where people trade with one another, back local small businesses, and keep each other safe. This platform is completely free to use.</p>
      <p>If you'd like to help keep it running, there are three voluntary ways to help:</p>
      <div class="help-btns">
        <button class="btn sm primary" data-act="help-watch-ad">📺 Watch an ad</button>
        <button class="btn sm primary" data-act="help-share">🤝 Share with a friend</button>
        <button class="btn sm primary" data-act="help-give">💝 Give</button>
      </div>
      <div id="giveOptions" hidden>
        <p>Thank you! A voluntary gift of any size is appreciated:</p>
        <div class="help-btns">
          <a class="btn sm" href="https://cash.app/$LOTWI1" target="_blank" rel="noopener">Cash App $LOTWI1</a>
          <a class="btn sm" href="https://venmo.com/u/LOTWI" target="_blank" rel="noopener">Venmo @LOTWI</a>
        </div>
      </div>
    </div>` : ''}
  </div>`;
}

function wireShell(){
  wireLangPicker();
  document.querySelectorAll('[data-tab]').forEach(b=>{
    b.addEventListener('click', ()=>{ tab = b.dataset.tab; subview = null; render(); });
  });
  wireMissionCard();
}

function wireMissionCard(){
  const missionBtn = document.querySelector('[data-act=toggle-mission]');
  if(missionBtn) missionBtn.addEventListener('click', ()=>{
    missionOpen = !missionOpen;
    document.getElementById('missionCard').innerHTML = missionCardHtml();
    wireMissionCard();
  });
  const watchBtn = document.querySelector('[data-act=help-watch-ad]');
  if(watchBtn) watchBtn.addEventListener('click', async ()=>{
    const done = await showAdGate('Watching one short ad helps keep Tightknit Exchange free for the neighborhood.');
    if(done) toast('Thank you for supporting Tightknit Exchange! 🙏');
  });
  const shareBtn = document.querySelector('[data-act=help-share]');
  if(shareBtn) shareBtn.addEventListener('click', async ()=>{
    const shareData = {
      title: 'Tightknit Exchange',
      text: "Hey neighbor! Join me on Tightknit Exchange - where we strengthen our community one stitch at a time. Buy, sell, find work, and see what's going on locally.",
      url: 'https://tightknit.lotwi.org/'
    };
    try{
      if(navigator.share){ await navigator.share(shareData); }
      else{
        await navigator.clipboard.writeText(shareData.text + ' ' + shareData.url);
        toast('Share message copied - paste it to a friend!');
      }
    }catch(e){ /* user cancelled the share sheet */ }
  });
  const giveBtn = document.querySelector('[data-act=help-give]');
  if(giveBtn) giveBtn.addEventListener('click', ()=>{
    const box = document.getElementById('giveOptions');
    if(box) box.hidden = !box.hidden;
  });
}

function backBar(label){
  return `<div class="wrap" style="padding-top:14px"><button class="link-btn" data-act="back">&larr; Back to ${esc_label(label)}</button></div>`;
}
function esc_label(s){ return s; }

async function renderTab(){
  const content = document.getElementById('tabContent');
  const isGuest = !!(profile && profile.is_guest);

  if(subview === 'new-listing'){
    content.innerHTML = backBar('Marketplace') + newListingFormHtml();
    wireBack(content, 'market');
    wireNewListingForm(content, session.user.id, ()=>{ subview=null; toast('Listing posted.'); renderTab(); });
    return;
  }
  if(subview === 'new-alert'){
    content.innerHTML = backBar('Alerts') + newAlertFormHtml();
    wireBack(content, 'alerts');
    wireNewAlertForm(content, session.user.id, ()=>{ subview=null; toast('Alert posted.'); renderTab(); });
    return;
  }
  if(subview === 'new-job'){
    content.innerHTML = backBar('Job board') + newJobFormHtml();
    wireBack(content, 'jobs');
    wireNewJobForm(content, session.user.id, ()=>{ subview=null; toast('Job posted.'); renderTab(); });
    return;
  }

  if(tab === 'map'){
    content.innerHTML = mapViewHtml();
    await initMap(content, profile, async ()=>{ profile = await getMyProfile(session.user.id); });
  } else if(tab === 'market'){
    content.innerHTML = marketViewHtml(isGuest);
    wireGuestBlocks(content);
    const nlBtn = content.querySelector('[data-act=new-listing]');
    if(nlBtn) nlBtn.addEventListener('click', ()=>{ subview='new-listing'; renderTab(); });
    await renderListings(content, session.user.id, !!(profile && (profile.is_admin || profile.is_moderator)), isGuest);
    await wireListingActions(content, ()=>renderTab(), session.user.id, isGuest);
  } else if(tab === 'board'){
    content.innerHTML = boardViewHtml(isGuest);
    if(!isGuest) wireBoardForm(content, session.user.id, ()=>renderTab());
    await renderPosts(content, session.user.id, !!(profile && (profile.is_admin || profile.is_moderator)), isGuest);
    wireBoardActions(content, ()=>renderTab());
  } else if(tab === 'jobs'){
    content.innerHTML = jobsViewHtml(isGuest);
    wireGuestBlocks(content);
    const njBtn = content.querySelector('[data-act=new-job]');
    if(njBtn) njBtn.addEventListener('click', ()=>{ subview='new-job'; renderTab(); });
    await renderJobs(content, session.user.id, !!(profile && (profile.is_admin || profile.is_moderator)), isGuest);
  } else if(tab === 'alerts'){
    content.innerHTML = alertsViewHtml(isGuest);
    wireGuestBlocks(content);
    const naBtn = content.querySelector('[data-act=new-alert]');
    if(naBtn) naBtn.addEventListener('click', ()=>{ subview='new-alert'; renderTab(); });
    await renderAlerts(content, session.user.id, !!(profile && (profile.is_admin || profile.is_moderator)));
    wireAlertActions(content, ()=>renderTab());
  } else if(tab === 'profile'){
    const canModerate = !!(profile.is_admin || profile.is_moderator);
    content.innerHTML = profileEditHtml(profile) + (isGuest?'':pushHtml()) + myDealsHtml(isGuest, servicesHtml(profile)) + (canModerate ? adminPanelHtml(profile) : '');
    renderMyDeals(content, session.user.id);
    if(!isGuest) wirePush(content, session.user.id);
    if(canModerate) renderAdminPanel(content, profile);
    wireProfileEdit(content, session.user.id,
      async ()=>{ profile = await getMyProfile(session.user.id); toast('Profile saved.'); renderTab(); },
      ()=>{ session=null; profile=null; tab='map'; render(); }
    );
  }
}

function wireBack(root, toTab){
  const b = root.querySelector('[data-act=back]');
  if(b) b.addEventListener('click', ()=>{ subview=null; tab=toTab; render(); });
}

boot().catch(()=>render());
