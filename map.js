import { supabase } from './supabaseClient.js';
import { esc, busy, guestBadgeHtml } from './auth.js';
import { openNeighborProfile, professionsHtml } from './neighbor.js';
import { dealActionsHtml, wireDealActions, amountHtml, wireMoneyInput, parseMoney, fmtMoney, checkPendingRatings, PAYER_ROLES } from './deals.js';

const MILES_TO_METERS = 1609.34;
const DEFAULT_CENTER = [39.8283, -98.5795]; // center of the US, used only if we truly have no location yet
const isDark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

// Deterministically jitter a lat/lng a small, fixed distance (150-400m) in a
// fixed direction derived from the user's id, so the map never shows anyone's
// exact coordinates — matches the "approximate pin, never exact" rule.
function jitter(lat, lng, id){
  let h = 0; for(const c of id) h = (h*31 + c.charCodeAt(0)) >>> 0;
  const angle = (h % 360) * Math.PI/180;
  const dist = 150 + (h % 250); // meters
  const dLat = (dist * Math.cos(angle)) / 111320;
  const dLng = (dist * Math.sin(angle)) / (111320 * Math.cos(lat*Math.PI/180));
  return [lat + dLat, lng + dLng];
}

function milesBetween(lat1, lng1, lat2, lng2){
  const R = 3958.8;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2-lat1), dLng = toRad(lng2-lng1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

const ICON_DOLLAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>';
const ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
const ICON_PERSON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6"/></svg>';

// Round, pin-shaped markers that match the app's look (a filled teardrop with
// a white border), instead of Leaflet's default blue-drop icon. "me" is solid
// accent blue with a dot; neighbors get a dark pin ringed green (offers
// services) or gray (neighbor only) with a small person glyph inside.
function pinIcon(kind, avatarUrl){
  const ring = kind==='services' ? '#2fb866' : kind==='neighbor' ? '#9aa5b5' : null;
  const inner = kind==='me'
    ? (avatarUrl
        ? `<div class="pin-shape pin-photo" style="border-color:#2563eb"><img src="${avatarUrl}" alt=""></div>`
        : `<div class="pin-shape pin-me"><span class="pin-dot"></span></div>`)
    : (avatarUrl
        ? `<div class="pin-shape pin-photo" style="border-color:${ring}"><img src="${avatarUrl}" alt=""></div>`
        : `<div class="pin-shape pin-person" style="border-color:${ring}">${ICON_PERSON}</div>`);
  return L.divIcon({
    className: 'map-pin-wrap',
    html: `<div class="map-pin">${inner}</div>`,
    iconSize: [34,34],
    iconAnchor: [17,32],
    popupAnchor: [0,-30]
  });
}

export function mapViewHtml(){
  return `<div class="wrap">
    <h1>Map</h1>
    <div class="row" style="gap:8px;margin:10px 0;position:relative">
      <div class="search-wrap" style="flex:1"><span class="search-ic">${ICON_SEARCH}</span><input id="neighborSearch" placeholder="Search"></div>
      <button class="icon-btn" id="priceFilterBtn" type="button" title="Filter by price" aria-pressed="false" style="width:auto;padding:0 10px;font-weight:700">$</button>
      <button class="icon-btn" id="locateBtn" type="button" title="Center on my pin">${ICON_LOCATE}</button>
      <div class="price-popover" id="pricePopover" hidden>
        <label class="f">Min price<input type="text" inputmode="decimal" data-money id="priceMin" placeholder="$0.00"></label>
        <label class="f">Max price<input type="text" inputmode="decimal" data-money id="priceMax" placeholder="Any"></label>
        <div class="row small" style="gap:8px;margin-top:4px">
          <button class="btn sm" type="button" id="priceClear">Clear</button>
          <button class="btn sm primary" type="button" id="priceApply">Apply</button>
        </div>
      </div>
    </div>
    <div class="map-wrap">
      <div id="map"></div>
      <div class="map-floating-box">
        <div class="row" style="align-items:center;gap:8px;margin-top:6px">
          <span class="small muted" style="white-space:nowrap">Radius: <b id="radiusLabel"></b></span>
          <input type="range" id="radiusSlider" min="5" max="100" step="5" style="flex:1">
        </div>
      </div>
    </div>
    <div class="card stack" style="margin-top:10px;gap:8px">
      <b>Browse location</b>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn sm" id="useCurrentBtn" type="button">📍 My Location</button>
        <button class="btn sm" id="useHomeBtn" type="button">🏠 Home</button>
        <button class="btn sm" id="saveHomeBtn" type="button" hidden>Set Home</button>
      </div>
      <div class="row" style="gap:8px">
        <input id="typedLocation" placeholder="City, ZIP, or address" style="flex:1">
        <button class="btn sm primary" id="typedLocationBtn" type="button">Go</button>
      </div>
      <div id="locPermBox" hidden>
        <p class="small" style="margin:4px 0">Location is off for this site, so the map can't center on you automatically.</p>
        <button class="btn sm primary" id="locPermBtn" type="button">Allow location</button>
        <p class="small muted" id="locPermHelp" hidden>If no popup appears: tap the lock/tune icon in Chrome's address bar → Permissions → Location → Allow, then reload.</p>
      </div>
    </div>
    <p class="small muted" id="mapHint"></p>
    <h2 id="neighborCount" style="margin-top:18px"></h2>
    <div id="neighborList" class="stack"></div>
  </div>`;
}

export async function initMap(root, me, onProfileUpdated){
  const mapHint = root.querySelector('#mapHint');

  let radiusMiles = Math.max(5, Math.min(100, Math.round((me.radius_miles || 25)/5)*5));
  const radiusSlider = root.querySelector('#radiusSlider');
  const radiusLabel = root.querySelector('#radiusLabel');
  radiusSlider.value = radiusMiles;
  radiusLabel.textContent = radiusMiles + ' mi';
  function paintRadius(){
    const pct = ((radiusMiles - 5) / (100 - 5)) * 100;
    radiusSlider.style.backgroundImage = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${pct}%, var(--line) ${pct}%, var(--line) 100%)`;
  }
  paintRadius();

  let homeCenter = (me.lat && me.lng) ? [me.lat, me.lng] : null;
  let center = homeCenter || DEFAULT_CENTER;
  const map = L.map(root.querySelector('#map')).setView(center, homeCenter?11:4);

  // Plain OpenStreetMap tiles — free, no API key, never goes down behind a paywall.
  // Dark mode is done with a CSS filter on the tile layer itself (below), not a
  // separate paid tile set, so the map always works regardless of theme.
  const tileAttr = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: tileAttr }).addTo(map);
  const mapEl = root.querySelector('#map');
  if(isDark()) mapEl.classList.add('map-dark');

  let radiusCircle = L.circle(center, {radius: radiusMiles*MILES_TO_METERS, color:'#2563eb', fillColor:'#2563eb', fillOpacity:.08}).addTo(map);

  // Your pin is NOT draggable — it sits at your saved home location.
  // Change it only via the Browse location controls under the map.
  const meMarker = L.marker(center, {draggable:false, title:'You', icon: pinIcon('me', me.avatar_url), zIndexOffset:1000}).addTo(map).bindPopup('You — approximate area you are browsing');
  const saveHomeBtn = root.querySelector('#saveHomeBtn');
  function setBrowseCenter(lat, lng, label){
    center = [lat, lng];
    map.setView(center, 11);
    radiusCircle.setLatLng(center);
    meMarker.setLatLng(center);
    const isHome = homeCenter && Math.abs(homeCenter[0]-lat)<1e-9 && Math.abs(homeCenter[1]-lng)<1e-9;
    saveHomeBtn.hidden = !!isHome;
    if(label) mapHint.textContent = label;
    loadNeighbors();
  }
  root.querySelector('#useHomeBtn').addEventListener('click', ()=>{
    if(homeCenter) setBrowseCenter(homeCenter[0], homeCenter[1], 'Showing neighbors near home.');
    else mapHint.textContent = 'No home location saved yet — use current location or type your city/ZIP, then save it as home.';
  });
  root.querySelector('#useCurrentBtn').addEventListener('click', ()=>{
    if(!navigator.geolocation){ mapHint.textContent = 'This browser does not support location.'; return; }
    mapHint.textContent = 'Finding your current location…';
    navigator.geolocation.getCurrentPosition(pos=>{
      setBrowseCenter(pos.coords.latitude, pos.coords.longitude, 'Showing neighbors near where you are now. Tap "Set Home" if this is home.');
    }, ()=>{ mapHint.textContent = 'Could not get your location — check location permission, or type a city/ZIP below.'; });
  });
  async function goTypedLocation(){
    const q = root.querySelector('#typedLocation').value.trim();
    if(!q) return;
    mapHint.textContent = 'Looking up ' + q + '…';
    try{
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q));
      const hits = await res.json();
      if(!hits.length){ mapHint.textContent = 'Could not find that place — try city + state, or a ZIP code.'; return; }
      setBrowseCenter(parseFloat(hits[0].lat), parseFloat(hits[0].lon), 'Showing neighbors near ' + hits[0].display_name.split(',').slice(0,2).join(',') + '.');
    }catch(e){ mapHint.textContent = 'Location lookup failed — check your connection and try again.'; }
  }
  root.querySelector('#typedLocationBtn').addEventListener('click', goTypedLocation);
  root.querySelector('#typedLocation').addEventListener('keydown', e=>{ if(e.key==='Enter'){ e.preventDefault(); goTypedLocation(); } });
  saveHomeBtn.addEventListener('click', async ()=>{
    const [lat,lng] = center;
    const {error} = await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
    if(error){ mapHint.textContent = 'Could not save home location: ' + error.message; return; }
    homeCenter = [lat,lng]; me.lat = lat; me.lng = lng;
    meMarker.setLatLng(homeCenter);
    saveHomeBtn.hidden = true;
    mapHint.textContent = 'Home location saved.' + (me.show_pin ? ' Your pin now shows here.' : ' Uncheck "Hide pin" in Me when you want neighbors to see it.');
    onProfileUpdated();
    loadNeighbors();
  });

  let saveTimer = null;
  radiusSlider.addEventListener('input', ()=>{
    radiusMiles = Number(radiusSlider.value);
    radiusLabel.textContent = radiusMiles + ' mi';
    paintRadius();
    radiusCircle.setRadius(radiusMiles*MILES_TO_METERS);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async ()=>{
      await supabase.from('profiles').update({radius_miles: radiusMiles}).eq('id', me.id);
      loadNeighbors();
    }, 500);
  });

  // Default browse center = where you are now (approximate is fine).
  // Saved home is only the fallback, and browsing never moves your pin.
  // First visit (no home saved): current location also becomes home.
  const locPermBox = root.querySelector('#locPermBox');
  function showLocPermBox(){
    if(locPermBox) locPermBox.hidden = false;
  }
  const locPermBtn = root.querySelector('#locPermBtn');
  if(locPermBtn) locPermBtn.addEventListener('click', ()=>{
    root.querySelector('#locPermHelp').hidden = false;
    root.querySelector('#useCurrentBtn').click();
  });
  if(navigator.permissions && navigator.permissions.query){
    navigator.permissions.query({name:'geolocation'}).then(st=>{
      if(st.state === 'denied') showLocPermBox();
      st.onchange = ()=>{ if(st.state === 'granted' && locPermBox) locPermBox.hidden = true; };
    }).catch(()=>{});
  }
  if(navigator.geolocation){
    mapHint.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(async pos=>{
      const lat = pos.coords.latitude, lng = pos.coords.longitude;
      if(!homeCenter){
        homeCenter = [lat,lng]; me.lat = lat; me.lng = lng;
        meMarker.setLatLng(homeCenter);
        await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
        setBrowseCenter(lat, lng, 'Location saved as home. Use the controls under the map to browse somewhere else.');
      }else{
        setBrowseCenter(lat, lng, 'Showing neighbors near where you are now. Tap Home to browse near home instead.');
      }
    }, ()=>{
      showLocPermBox();
      mapHint.textContent = homeCenter
        ? 'Showing neighbors near home. Allow location or type a city/ZIP under the map to browse elsewhere.'
        : 'Could not get your location — type your city or ZIP under the map, then save it as home.';
      loadNeighbors();
    }, {timeout:8000, maximumAge:60000});
  }else if(!homeCenter){
    mapHint.textContent = 'Type your city or ZIP under the map, then save it as home.';
  }

  let allNeighbors = [];
  let neighborMarkers = [];
  let searchTerm = '';
  let priceMin = null, priceMax = null;

  function priceButtonLabel(){
    if(priceMin==null && priceMax==null) return '$';
    return `${priceMin!=null?fmtMoney(priceMin):fmtMoney(0)}\u2013${priceMax!=null?fmtMoney(priceMax):'\u221e'}`;
  }

  let loadSeq = 0;
  async function loadNeighbors(){
    const seq = ++loadSeq;
    const reqCenter = [...center], reqRadius = radiusMiles;
    // Preferred: server returns approximate (jittered) pins and rounded
    // distances only — exact neighbor coordinates never reach the browser.
    const activityPromise = loadContactRequests();
    const rpc = await supabase.rpc('neighbor_pins', {
      my_lat: reqCenter[0], my_lng: reqCenter[1], p_radius: reqRadius
    });
    if(seq !== loadSeq) return; // a newer load (e.g. current location) superseded this one
    if(rpc.error){ console.warn('neighbor_pins failed', rpc.error.message); mapHint.textContent = 'Neighbor lookup error: ' + rpc.error.message; }
    if(!rpc.error && Array.isArray(rpc.data)){
      allNeighbors = rpc.data
        .map(n=>({ ...n, distance: Number(n.distance_miles) }))
        .sort((a,b)=> a.distance - b.distance);
      await activityPromise;
      renderList();
      return;
    }
    // Fallback until the safety SQL update has been run in Supabase.
    let fb = await supabase.from('profiles')
      .select('id,display_name,avatar_url,about,neighborhood,city,state,professions,delivery_driver,price_from,lat,lng,show_pin,is_guest')
      .not('lat','is', null).neq('id', me.id);
    if(fb.error) fb = await supabase.from('profiles')
      .select('id,display_name,avatar_url,about,neighborhood,city,state,professions,delivery_driver,price_from,lat,lng,show_pin')
      .not('lat','is', null).neq('id', me.id);
    const {data: neighbors, error} = fb;
    if(seq !== loadSeq) return;
    if(error || !neighbors){ allNeighbors = []; renderList(); return; }
    allNeighbors = neighbors
      .map(n=>({ ...n, distance: milesBetween(reqCenter[0], reqCenter[1], n.lat, n.lng) }))
      .filter(n=> n.distance <= reqRadius)
      .sort((a,b)=> a.distance - b.distance);
    await activityPromise;
    renderList();
  }


  let pendingRequests = {}; // requester_id -> request id
  let pendingDeliveries = {}; // client_id -> deal
  let activeDeals = {}; // other_id -> [deals]
  let myRated = new Set();
  let jobPrompts = {}; // other_id -> [apps]
  let promptNeighbors = []; // prompt people outside radius/search, pinned top
  const viewedApps = new Set();
  async function loadContactRequests(){
    // All five lookups at once instead of one after another.
    const [{data: reqs},{data: dels},{data: myDeals},{data: ratings},{data: apps}] = await Promise.all([
      supabase.from('contact_requests')
        .select('id,requester_id').eq('target_id', me.id).eq('status','pending'),
      supabase.from('deals')
        .select('id,party_a,title,payment_method,amount_cents')
        .eq('party_b', me.id).eq('role_b','driver').eq('kind','delivery').eq('status','requested'),
      supabase.from('deals').select('*').or(`party_a.eq.${me.id},party_b.eq.${me.id}`)
        .in('status',['requested','active','awaiting_confirmation','completed']),
      supabase.from('ratings').select('deal_id').eq('rater_id', me.id),
      supabase.from('job_applications')
        .select('*, jobs!inner(id,title,owner_id)')
        .in('stage',['applied','proceed','interview_sent','interview_accepted','hire_sent'])
    ]);
    pendingRequests = {};
    (reqs||[]).forEach(r=>pendingRequests[r.requester_id]=r.id);
    pendingDeliveries = {};
    (dels||[]).forEach(d=>pendingDeliveries[d.party_a]=d);
    myRated = new Set((ratings||[]).map(r=>r.deal_id));
    activeDeals = {};
    (myDeals||[]).forEach(d=>{
      // Completed deals only prompt for legacy leftovers: unpaid card
      // (payer still owes Pay) or a missing amount to set.
      if(d.status==='completed'){
        const myRole = d.party_a===me.id ? d.role_a : d.role_b;
        const owesPay = d.payment_method==='card' && d.amount_cents && !d.paid && PAYER_ROLES.includes(myRole);
        const needsAmount = !d.amount_cents && d.payment_method!=='barter';
        if(!owesPay && !needsAmount) return;
      }
      const other = d.party_a===me.id ? d.party_b : d.party_a;
      (activeDeals[other] = activeDeals[other] || []).push(d);
    });
    jobPrompts = {};
    (apps||[]).forEach(a=>{
      const employer = a.jobs.owner_id;
      if(employer!==me.id && a.applicant_id!==me.id) return;
      const other = employer===me.id ? a.applicant_id : employer;
      (jobPrompts[other] = jobPrompts[other] || []).push(a);
    });
    // Anyone with a waiting prompt gets a card pinned to the top of
    // Neighbors even if they are outside the radius/search (v117) —
    // prompts must never be stranded where nobody can tap them.
    const promptIds = [...new Set([...Object.keys(activeDeals),
      ...Object.keys(jobPrompts), ...Object.keys(pendingRequests)])]
      .filter(id=>!allNeighbors.some(n=>n.id===id));
    promptNeighbors = [];
    if(promptIds.length){
      let pr = await supabase.from('profiles')
        .select('id,display_name,avatar_url,about,neighborhood,city,state,professions,delivery_driver,is_guest')
        .in('id', promptIds);
      if(pr.error) pr = await supabase.from('profiles')
        .select('id,display_name,avatar_url,about,neighborhood,city,state,professions,delivery_driver')
        .in('id', promptIds);
      const profs = pr.data;
      promptNeighbors = (profs||[]).map(n=>({...n, show_pin:false, distance:0, _prompt:true}));
    }
  }
  function wireContactRequestCards(){
    root.querySelectorAll('[data-del-accept],[data-del-decline]').forEach(btn=>{
      btn.addEventListener('click', async e=>{
        e.stopPropagation();
        const id = btn.dataset.delAccept || btn.dataset.delDecline;
        busy(btn);
        const del = Object.values(pendingDeliveries).find(d=>d.id===id);
        const firstStep = del && del.payment_method!=='card' ? 'got_payment' : 'picked_up';
        await supabase.from('deals').update({status: btn.dataset.delAccept?'active':'cancelled', delivery_step: btn.dataset.delAccept?firstStep:null}).eq('id', id);
        await loadContactRequests(); renderList();
      });
    });
    root.querySelectorAll('[data-contact-req]').forEach(card=>{
      const id=card.dataset.contactReq;
      const stop=e=>e.stopPropagation();
      card.querySelectorAll('button,input,label').forEach(el=>el.addEventListener('click',stop));
      card.querySelector('[data-req-decline]').onclick=async e=>{
        busy(e.currentTarget);
        await supabase.rpc('respond_contact_request',{p_id:id,p_accept:false});
        await loadContactRequests(); renderList();
      };
      card.querySelector('[data-req-accept]').onclick=()=>{
        const opts=card.querySelector('[data-req-options]');
        opts.hidden=!opts.hidden;
      };
      card.querySelector('[data-req-share]').onclick=async(e)=>{
        busy(e.currentTarget);
        const addr=card.querySelector(`input[name="addr-${id}"]:checked`).value;
        await supabase.rpc('respond_contact_request',{p_id:id,p_accept:true,
          p_phone:card.querySelector('[data-share-phone]').checked,
          p_email:card.querySelector('[data-share-email]').checked,
          p_address:addr||null});
        await loadContactRequests(); renderList();
      };
    });
  }


  function jobPromptHtml(a, n){
    const employer = a.jobs.owner_id===me.id;
    const viewed = viewedApps.has(a.id);
    let btns='';
    if(employer && (!a.stage || a.stage==='applied')){
      btns = `<button class="btn sm" data-job-info="${a.id}">Info</button>` +
        (viewed?` <button class="btn sm primary" data-job-proceed="${a.id}">Proceed</button> <button class="btn sm" data-job-ignore="${a.id}">Ignore</button>`:'');
    } else if(employer && a.stage!=='hired' && a.stage!=='closed' && a.stage!=='hire_sent'){
      btns = `<button class="btn sm" data-job-contact="${a.id}">Contact</button> <button class="btn sm primary" data-job-interview="${a.id}">Interview</button> <button class="btn sm" data-job-reject="${a.id}">Reject</button> <button class="btn sm" data-job-hire="${a.id}" style="background:#22c55e;color:#fff">Hire</button>`;
    } else if(!employer && (a.stage==='interview_sent' || a.stage==='hire_sent')){
      btns = `<button class="btn sm" data-job-view="${a.id}">View</button>` +
        (viewed?` <button class="btn sm" data-job-emp-reject="${a.id}">Reject</button> <button class="btn sm primary" data-job-emp-accept="${a.id}">Accept</button>`:'');
    }
    return `<div data-job-prompt style="margin-top:8px">
      <div class="small" style="text-align:center;margin-bottom:6px">💼 ${esc(a.jobs.title)} · ${employer?'applied':'application update'}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:center">${btns}</div>
    </div>`;
  }
  function infoOverlay(title, bodyHtml){
    const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
    overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
      <h2 style="margin-top:0">${esc(title)}</h2>${bodyHtml}
      <button class="btn primary" data-close style="margin-top:10px">Close</button></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-close]').onclick=()=>overlay.remove();
    overlay.addEventListener('click',e=>{ if(e.target===overlay) overlay.remove(); });
  }
  function detailsForm(title, fields, submitLabel){
    return new Promise(resolve=>{
      const overlay=document.createElement('div'); overlay.className='ad-gate-overlay';
      overlay.innerHTML=`<div class="ad-gate-card" style="text-align:left;max-height:88vh;overflow:auto">
        <h2 style="margin-top:0">${esc(title)}</h2>
        ${fields.map(f=>f.type==='checkbox'
          ? `<label class="row small"><input type="checkbox" data-f="${f.name}" ${f.checked?'checked':''}> ${esc(f.label)}</label>`
          : `<label class="f">${esc(f.label)}<input data-f="${f.name}" type="${f.type||'text'}" value="${esc(f.value||'')}"></label>`).join('')}
        <button class="btn primary" data-send>${esc(submitLabel)}</button>
        <button class="btn" data-cancel>Cancel</button></div>`;
      document.body.appendChild(overlay);
      const sync=()=>{
        fields.forEach(f=>{
          if(f.sameAs){
            const cb=overlay.querySelector(`[data-f="${f.name}"]`);
            const input=overlay.querySelector(`[data-f="${f.target}"]`);
            if(cb.checked) input.value=f.sameAs;
          }
        });
      };
      overlay.querySelectorAll('input[type=checkbox]').forEach(c=>c.onchange=sync); sync();
      overlay.querySelector('[data-cancel]').onclick=()=>{ overlay.remove(); resolve(null); };
      overlay.querySelector('[data-send]').onclick=()=>{
        const out={};
        fields.forEach(f=>{
          const el=overlay.querySelector(`[data-f="${f.name}"]`);
          out[f.name]=f.type==='checkbox'?el.checked:el.value.trim();
        });
        overlay.remove(); resolve(out);
      };
    });
  }
  function wireJobPrompts(){
    const allApps=Object.values(jobPrompts).flat();
    const find=id=>allApps.find(a=>a.id===id);
    const rerender=async()=>{ await loadContactRequests(); renderList(); };
    root.querySelectorAll('[data-job-prompt] button').forEach(btn=>btn.addEventListener('click',e=>e.stopPropagation()));
    root.querySelectorAll('[data-job-info]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      const a=find(btn.dataset.jobInfo);
      const {data:contact}=await supabase.rpc('applicant_contact',{p_app:a.id});
      const c=(contact&&contact[0])||{};
      infoOverlay('Applicant info',`
        ${a.message?`<p>${esc(a.message)}</p>`:'<p class="muted">No message included.</p>'}
        ${a.resume_url?`<p><a href="${esc(a.resume_url)}" target="_blank">📄 Resume</a></p>`:''}
        ${c.phone?`<div>📞 ${esc(c.phone)}</div>`:''}
        ${c.contact_email?`<div>✉️ ${esc(c.contact_email)}</div>`:''}`);
      viewedApps.add(a.id); renderList();
    });
    root.querySelectorAll('[data-job-proceed]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      await supabase.from('job_applications').update({stage:'proceed'}).eq('id',btn.dataset.jobProceed); rerender();
    });
    root.querySelectorAll('[data-job-ignore],[data-job-reject]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      const id=btn.dataset.jobIgnore||btn.dataset.jobReject;
      const {data,error}=await supabase.from('job_applications').update({stage:'closed',status:'declined'}).eq('id',id).select('id');
      if(error){ alert(error.message); busy(btn,false); return; }
      if(!data||!data.length){ alert('Could not update that application.'); busy(btn,false); return; }
      rerender();
    });
    root.querySelectorAll('[data-job-contact]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      const a=find(btn.dataset.jobContact);
      const {data:contact}=await supabase.rpc('applicant_contact',{p_app:a.id});
      const c=(contact&&contact[0])||{};
      infoOverlay('Contact',`${c.phone?`<div>📞 <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></div>`:''}${c.contact_email?`<div>✉️ <a href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a></div>`:''}${!c.phone&&!c.contact_email?'<p class="muted">No contact info on file.</p>':''}`);
      busy(btn,false);
    });
    root.querySelectorAll('[data-job-interview]').forEach(btn=>btn.onclick=async()=>{
      const a=find(btn.dataset.jobInterview);
      const info=await detailsForm('Interview',[
        {name:'location',label:'Interview location'},
        {name:'phone',label:'Employer contact number',type:'tel'},
        {name:'when',label:'Interview date and time',type:'datetime-local'},
        {name:'bring',label:'What to bring'},
        {name:'details',label:'Extra details'}
      ],'Send interview');
      if(!info) return;
      busy(btn);
      await supabase.from('job_applications').update({stage:'interview_sent',interview:info}).eq('id',a.id); rerender();
    });
    root.querySelectorAll('[data-job-hire]').forEach(btn=>btn.addEventListener('click',async e=>{ e.stopPropagation(); e.preventDefault();
      const a=find(btn.dataset.jobHire) || allApps[0];
      const iv=a.interview||{};
      const info=await detailsForm('Hire',[
        {name:'location',label:'Work location',value:iv.location||''},
        {name:'same_location',label:'Same location as interview',type:'checkbox',checked:true,sameAs:iv.location||'',target:'location'},
        {name:'phone',label:'Employer contact number',type:'tel',value:iv.phone||''},
        {name:'same_number',label:'Same number as interview',type:'checkbox',checked:true,sameAs:iv.phone||'',target:'phone'},
        {name:'when',label:'First day start date and time',type:'datetime-local'},
        {name:'bring',label:'What to bring'},
        {name:'wear',label:'Dress code / what to wear'},
        {name:'details',label:'Extra details'}
      ],'Send hire details');
      if(!info) return;
      busy(btn);
      await supabase.from('job_applications').update({stage:'hire_sent',hire_info:info,status:'accepted'}).eq('id',a.id); rerender();
    }));
    root.querySelectorAll('[data-job-view]').forEach(btn=>btn.onclick=()=>{
      const a=find(btn.dataset.jobView);
      const info=a.stage==='hire_sent'?(a.hire_info||{}):(a.interview||{});
      infoOverlay(a.stage==='hire_sent'?'Hire details':'Interview',`
        ${info.location?`<div>📍 ${esc(info.location)}</div>`:''}
        ${info.phone?`<div>📞 ${esc(info.phone)}</div>`:''}
        ${info.when?`<div>🗓 ${esc(new Date(info.when).toLocaleString())}</div>`:''}
        ${info.bring?`<div>Bring: ${esc(info.bring)}</div>`:''}
        ${info.wear?`<div>Wear: ${esc(info.wear)}</div>`:''}
        ${info.details?`<p>${esc(info.details)}</p>`:''}`);
      viewedApps.add(a.id); renderList();
    });
    root.querySelectorAll('[data-job-emp-reject]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      const {data,error}=await supabase.from('job_applications').update({stage:'closed',status:'declined'}).eq('id',btn.dataset.jobEmpReject).select('id');
      if(error){ alert(error.message); busy(btn,false); return; }
      if(!data||!data.length){ alert('Could not update that application.'); busy(btn,false); return; }
      rerender();
    });
    root.querySelectorAll('[data-job-emp-accept]').forEach(btn=>btn.onclick=async()=>{
      busy(btn);
      const a=find(btn.dataset.jobEmpAccept);
      await supabase.from('job_applications').update({stage:a.stage==='hire_sent'?'hired':'interview_accepted'}).eq('id',a.id); rerender();
    });
  }

  function renderList(){
    neighborMarkers.forEach(m=>map.removeLayer(m));
    neighborMarkers = [];

    let list = allNeighbors;
    if(priceMin!=null || priceMax!=null){
      list = list.filter(n=>{
        const prices=(n.professions||[]).flatMap(p=>(p.services||[]).map(sv=>sv.price).filter(v=>v!=null));
        if(!prices.length) return false;
        const lo=Math.min(...prices);
        if(priceMin!=null && lo < priceMin) return false;
        if(priceMax!=null && lo > priceMax) return false;
        return true;
      });
    }
    if(searchTerm){
      const t = searchTerm.toLowerCase();
      list = list.filter(n=>
        (n.display_name||'').toLowerCase().includes(t) ||
        (n.professions||[]).some(p=>(p.profession||'').toLowerCase().includes(t))
      );
    }

    const prio=n=>(activeDeals[n.id]||jobPrompts[n.id])?3:(pendingRequests[n.id]?1:0);
    list = [...list].sort((a,b)=>prio(b)-prio(a));
    // Prompt cards bypass radius/search/price filters, pinned on top.
    const injected = promptNeighbors.filter(n=>!list.some(x=>x.id===n.id));
    if(injected.length) list = [...injected, ...list];
    list.forEach(n=>{
      if(!n.show_pin || n.lat==null || n.lng==null) return; // in list, no pin
      const [jl, jg] = [n.lat, n.lng]; // already approximate from the server
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      const kind = (n.delivery_driver || (n.professions||[]).length) ? 'services' : 'neighbor';
      const place = [n.neighborhood, n.city, n.state].filter(Boolean).join(', ');
      const popup = `<div style="width:240px;max-width:70vw;max-height:280px;overflow-y:auto;-webkit-overflow-scrolling:touch">
        <div style="display:flex;gap:8px;align-items:center">
          ${n.avatar_url?`<img src="${esc(n.avatar_url)}" style="width:40px;height:40px;border-radius:50%;object-fit:cover">`:''}
          <div>${n.is_sample?'<div style="font-weight:800;color:#b45309">[SAMPLE]</div>':''}<b class="notranslate">${esc(n.display_name)}</b> ${n.is_guest?guestBadgeHtml:''}${place?`<div style="font-size:.8em;opacity:.75">${esc(place)}</div>`:''}</div>
        </div>
        ${profLine?professionsHtml(n.professions):'<div style="margin-top:6px;opacity:.75">Neighbor</div>'}        ${n.delivery_driver?'<div>🚗 Delivers for neighbors</div>':''}
        ${n.about?`<div style="margin-top:6px;font-size:.9em">${esc(n.about)}</div>`:''}
        <div style="margin-top:6px;font-size:.85em;opacity:.75">≈ ${n.distance.toFixed(1)} mi away</div>
      </div>`;
      const marker = L.marker([jl,jg], {icon: pinIcon(kind, n.avatar_url)}).addTo(map).bindPopup(popup + '<button class="btn sm primary" data-view-profile style="margin-top:8px">View profile</button>', {maxWidth:280, maxHeight:320});
      marker.on('popupopen', e=>{
        const btn = e.popup.getElement().querySelector('[data-view-profile]');
        if(btn) btn.addEventListener('click', ()=>{ map.closePopup(); openNeighborProfile(n, me.id, !!me.is_guest); });
      });
      neighborMarkers.push(marker);
    });

    root.querySelector('#neighborCount').textContent = `${list.length} neighbor${list.length===1?'':'s'} · within ${radiusMiles} mi`;
    root.querySelector('#neighborList').innerHTML = list.length ? list.map(n=>{
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      const _prices=(n.professions||[]).flatMap(p=>(p.services||[]).map(sv=>sv.price).filter(v=>v!=null)); const priceLine=_prices.length?`From ${fmtMoney(Math.min(..._prices))}`:'';
      const reqId = pendingRequests[n.id];
      const del = pendingDeliveries[n.id];
      return `<div class="card ${jobPrompts[n.id]?'kind-jobapp':activeDeals[n.id]?'kind-'+activeDeals[n.id][0].kind:reqId?'kind-contact':''}" data-neighbor-id="${n.id}" ${reqId?`data-contact-req="${reqId}"`:''} style="cursor:pointer" title="View profile">
        <div class="row between">
          <div>${n.is_sample?'<div style="font-weight:800;color:#b45309">[SAMPLE]</div>':''}<b class="notranslate">${esc(n.display_name)}</b> ${n.is_guest?guestBadgeHtml:''}${(n.delivery_driver||profLine||priceLine)?`<div class="small muted">${[profLine, n.delivery_driver?'Delivers':'', priceLine].filter(Boolean).join(' · ')}</div>`:'<div class="small muted">Neighbor</div>'}</div>
          ${n._prompt?'':n.show_pin?`<span class="small muted">${n.distance.toFixed(1)} mi</span>`:'<span class="small muted">pin hidden</span>'}
        </div>
        ${(jobPrompts[n.id]||[]).map(a=>jobPromptHtml(a,n)).join('')}
        ${(activeDeals[n.id]||[]).map(d=>`<div data-deal-prompt style="margin-top:8px">
          <div class="small" style="text-align:center">${esc(d.title)} · ${esc(d.status.replace(/_/g,' '))} · pay by ${esc({barter:'trade',cashapp:'Cash App',venmo:'Venmo',zelle:'Zelle'}[d.payment_method]||d.payment_method)}</div>
          <div style="text-align:center;margin-bottom:6px">${amountHtml(d)}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:center">${dealActionsHtml(d, me.id, n.display_name, myRated, !!me.is_guest)}</div>
        </div>`).join('')}
        ${reqId?`<div style="margin-top:8px">
          <div class="small" style="text-align:center;margin-bottom:6px">Share contact?</div>
          <div class="row" style="gap:8px">
            <button class="btn sm" data-req-decline style="flex:1">Ignore</button>
            <button class="btn sm primary" data-req-accept style="flex:1">Share</button>
          </div>
          <div data-req-options hidden style="margin-top:8px">
            <div class="row small" style="gap:12px;flex-wrap:wrap">
              <label class="row"><input type="checkbox" data-share-phone> Phone</label>
              <label class="row"><input type="checkbox" data-share-email> Email</label>
              </div><div class="row small" style="gap:12px;flex-wrap:nowrap;margin-top:6px"><label class="row"><input type="radio" name="addr-${reqId}" value="" checked> None</label>
              <label class="row"><input type="radio" name="addr-${reqId}" value="approximate"> Approx.</label>
              <label class="row"><input type="radio" name="addr-${reqId}" value="precise"> Precise</label>
            </div>
            <button class="btn sm primary" data-req-share style="margin-top:6px;width:100%">Share selected</button>
          </div>
        </div>`:''}
      </div>`;
    }).join('') : '<div class="card muted">No neighbors in range yet.</div>';
    root.querySelectorAll('[data-neighbor-id]').forEach(card=>{
      card.addEventListener('click', ()=>{
        const n = allNeighbors.find(x=>x.id===card.dataset.neighborId)
          || promptNeighbors.find(x=>x.id===card.dataset.neighborId);
        if(n) openNeighborProfile(n, me.id, !!me.is_guest);
      });
    });
    wireContactRequestCards();
    wireJobPrompts();
    const allActive = Object.values(activeDeals).flat();
    const nameMap={}; list.forEach(n=>nameMap[n.id]=n.display_name);
    wireDealActions(root, allActive, me.id, nameMap, async ()=>{ await loadContactRequests(); renderList(); });
  }

  root.querySelector('#neighborSearch').addEventListener('input', e=>{ searchTerm = e.target.value; renderList(); });

  root.querySelector('#locateBtn').addEventListener('click', ()=>{ map.setView(center, 13); });

  const priceBtn = root.querySelector('#priceFilterBtn');
  const popover = root.querySelector('#pricePopover');
  priceBtn.addEventListener('click', ()=>{ popover.hidden = !popover.hidden; });
  wireMoneyInput(root.querySelector('#priceMin')); wireMoneyInput(root.querySelector('#priceMax'));
  root.querySelector('#priceApply').addEventListener('click', ()=>{
    const minV = root.querySelector('#priceMin').value.replace(/[^0-9.]/g,'');
    const maxV = root.querySelector('#priceMax').value.replace(/[^0-9.]/g,'');
    priceMin = minV===''? null : Number(minV);
    priceMax = maxV===''? null : Number(maxV);
    priceBtn.textContent = priceButtonLabel();
    priceBtn.classList.toggle('on', priceMin!=null || priceMax!=null);
    popover.hidden = true;
    renderList();
  });
  root.querySelector('#priceClear').addEventListener('click', ()=>{
    priceMin = null; priceMax = null;
    root.querySelector('#priceMin').value = '';
    root.querySelector('#priceMax').value = '';
    priceBtn.textContent = priceButtonLabel();
    priceBtn.classList.remove('on');
    popover.hidden = true;
    renderList();
  });
  document.addEventListener('click', e=>{
    if(!popover.hidden && !popover.contains(e.target) && e.target!==priceBtn) popover.hidden = true;
  });

  await loadNeighbors();
  checkPendingRatings(me.id);
}
