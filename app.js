import { supabase } from './supabaseClient.js';
import { getSession, getMyProfile, authGateHtml, wireAuthForm } from './auth.js';
import { setupFormHtml, profileEditHtml, wireSetupForm, wireProfileEdit } from './profile.js';
import { mapViewHtml, initMap } from './map.js';
import { marketViewHtml, renderListings, newListingFormHtml, wireNewListingForm, wireListingActions } from './market.js';
import { boardViewHtml, renderPosts, wireBoardForm, wireBoardActions } from './board.js';
import { alertsViewHtml, renderAlerts, newAlertFormHtml, wireNewAlertForm, wireAlertActions } from './alerts.js';

let session = null;
let profile = null;
let tab = 'map';
let subview = null; // 'new-listing' | 'new-alert' | null
let authMode = window.location.hash === '#reset' ? 'reset' : 'signin';
let authError = '';
let toastTimer = null;

function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>{ t.hidden = true; }, 3500);
}

async function boot(){
  session = await getSession();
  supabase.auth.onAuthStateChange((_event, newSession)=>{
    session = newSession;
    loadProfileAndRender();
  });
  await loadProfileAndRender();
}

async function loadProfileAndRender(){
  if(session){
    try{ profile = await getMyProfile(session.user.id); }
    catch(e){ profile = null; }
  } else {
    profile = null;
  }
  render();
}

async function handleAuthDone(result){
  if(result.navigate){ authMode = result.navigate; authError = ''; }
  if(result.message) toast(result.message);
  if(result.refresh){ await loadProfileAndRender(); return; }
  render();
}

function render(){
  const app = document.getElementById('app');
  if(!session){
    app.innerHTML = authGateHtml(authMode, authError);
    wireAuthForm(app, handleAuthDone);
    return;
  }
  if(!profile){
    app.innerHTML = setupFormHtml();
    wireSetupForm(app, session.user.id, async ()=>{ toast('Welcome to Tightknit Exchange!'); await loadProfileAndRender(); });
    return;
  }
  app.innerHTML = shellHtml();
  wireShell();
  renderTab();
}

function shellHtml(){
  return `<header class="top"><div class="wrap row between">
    <div class="brandbar"><div class="logo-mark" role="img" aria-label="Tightknit Exchange logo"></div><div class="brand">Tightknit <i>Exchange</i></div></div>
    <button class="btn sm" data-tab="profile">Me</button>
  </div></header>
  <main><div id="tabContent"></div></main>
  <nav class="tabs">
    <button data-tab="map" class="${tab==='map'?'on':''}">Map</button>
    <button data-tab="market" class="${tab==='market'?'on':''}">Market</button>
    <button data-tab="board" class="${tab==='board'?'on':''}">Board</button>
    <button data-tab="alerts" class="${tab==='alerts'?'on':''}">Alerts</button>
    <button data-tab="profile" class="${tab==='profile'?'on':''}">Me</button>
  </nav>`;
}

function wireShell(){
  document.querySelectorAll('[data-tab]').forEach(b=>{
    b.addEventListener('click', ()=>{ tab = b.dataset.tab; subview = null; render(); });
  });
}

function backBar(label){
  return `<div class="wrap" style="padding-top:14px"><button class="link-btn" data-act="back">&larr; Back to ${esc_label(label)}</button></div>`;
}
function esc_label(s){ return s; }

async function renderTab(){
  const content = document.getElementById('tabContent');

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

  if(tab === 'map'){
    content.innerHTML = mapViewHtml();
    await initMap(content, profile, async ()=>{ profile = await getMyProfile(session.user.id); });
  } else if(tab === 'market'){
    content.innerHTML = marketViewHtml();
    content.querySelector('[data-act=new-listing]').addEventListener('click', ()=>{ subview='new-listing'; renderTab(); });
    await renderListings(content, session.user.id);
    await wireListingActions(content, ()=>renderTab());
  } else if(tab === 'board'){
    content.innerHTML = boardViewHtml();
    wireBoardForm(content, session.user.id, ()=>renderTab());
    await renderPosts(content, session.user.id);
    wireBoardActions(content, ()=>renderTab());
  } else if(tab === 'alerts'){
    content.innerHTML = alertsViewHtml();
    content.querySelector('[data-act=new-alert]').addEventListener('click', ()=>{ subview='new-alert'; renderTab(); });
    await renderAlerts(content, session.user.id);
    wireAlertActions(content, ()=>renderTab());
  } else if(tab === 'profile'){
    content.innerHTML = profileEditHtml(profile);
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

boot();
