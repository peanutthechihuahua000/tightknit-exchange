import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';
import { openNeighborProfile, professionsHtml } from './neighbor.js';
import { dealActionsHtml, wireDealActions } from './deals.js';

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
        <label class="f">Min price<input type="number" id="priceMin" min="0" step="1" placeholder="0"></label>
        <label class="f">Max price<input type="number" id="priceMax" min="0" step="1" placeholder="Any"></label>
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
    return `$${priceMin!=null?priceMin:0}\u2013${priceMax!=null?priceMax:'\u221e'}`;
  }

  let loadSeq = 0;
  async function loadNeighbors(){
    const seq = ++loadSeq;
    const reqCenter = [...center], reqRadius = radiusMiles;
    // Preferred: server returns approximate (jittered) pins and rounded
    // distances only — exact neighbor coordinates never reach the browser.
    const rpc = await supabase.rpc('neighbor_pins', {
      my_lat: reqCenter[0], my_lng: reqCenter[1], p_radius: reqRadius
    });
    if(seq !== loadSeq) return; // a newer load (e.g. current location) superseded this one
    if(rpc.error){ console.warn('neighbor_pins failed', rpc.error.message); mapHint.textContent = 'Neighbor lookup error: ' + rpc.error.message; }
    if(!rpc.error && Array.isArray(rpc.data)){
      allNeighbors = rpc.data
        .map(n=>({ ...n, distance: Number(n.distance_miles) }))
        .sort((a,b)=> a.distance - b.distance);
      await loadContactRequests();
      renderList();
      return;
    }
    // Fallback until the safety SQL update has been run in Supabase.
    const {data: neighbors, error} = await supabase.from('profiles')
      .select('id,display_name,avatar_url,about,neighborhood,city,state,professions,delivery_driver,price_from,lat,lng,show_pin')
      .not('lat','is', null).neq('id', me.id);
    if(seq !== loadSeq) return;
    if(error || !neighbors){ allNeighbors = []; renderList(); return; }
    allNeighbors = neighbors
      .map(n=>({ ...n, distance: milesBetween(reqCenter[0], reqCenter[1], n.lat, n.lng) }))
      .filter(n=> n.distance <= reqRadius)
      .sort((a,b)=> a.distance - b.distance);
    await loadContactRequests();
    renderList();
  }


  let pendingRequests = {}; // requester_id -> request id
  let pendingDeliveries = {}; // client_id -> deal
  let activeDeals = {}; // other_id -> [deals]
  let myRated = new Set();
  async function loadContactRequests(){
    const {data: reqs} = await supabase.from('contact_requests')
      .select('id,requester_id').eq('target_id', me.id).eq('status','pending');
    pendingRequests = {};
    (reqs||[]).forEach(r=>pendingRequests[r.requester_id]=r.id);
    const {data: dels} = await supabase.from('deals')
      .select('id,party_a,title,payment_method,amount_cents')
      .eq('party_b', me.id).eq('role_b','driver').eq('kind','delivery').eq('status','requested');
    pendingDeliveries = {};
    (dels||[]).forEach(d=>pendingDeliveries[d.party_a]=d);
    const [{data: myDeals},{data: ratings}] = await Promise.all([
      supabase.from('deals').select('*').or(`party_a.eq.${me.id},party_b.eq.${me.id}`)
        .in('status',['requested','active','awaiting_confirmation']),
      supabase.from('ratings').select('deal_id').eq('rater_id', me.id)
    ]);
    myRated = new Set((ratings||[]).map(r=>r.deal_id));
    activeDeals = {};
    (myDeals||[]).forEach(d=>{
      const other = d.party_a===me.id ? d.party_b : d.party_a;
      (activeDeals[other] = activeDeals[other] || []).push(d);
    });
  }
  function wireContactRequestCards(){
    root.querySelectorAll('[data-del-accept],[data-del-decline]').forEach(btn=>{
      btn.addEventListener('click', async e=>{
        e.stopPropagation();
        const id = btn.dataset.delAccept || btn.dataset.delDecline;
        btn.disabled = true;
        const del = Object.values(pendingDeliveries).find(d=>d.id===id);
        const firstStep = del && del.payment_method!=='card' ? 'depart_buyer' : 'depart_pickup';
        await supabase.from('deals').update({status: btn.dataset.delAccept?'active':'cancelled', delivery_step: btn.dataset.delAccept?firstStep:null}).eq('id', id);
        await loadContactRequests(); renderList();
      });
    });
    root.querySelectorAll('[data-contact-req]').forEach(card=>{
      const id=card.dataset.contactReq;
      const stop=e=>e.stopPropagation();
      card.querySelectorAll('button,input,label').forEach(el=>el.addEventListener('click',stop));
      card.querySelector('[data-req-decline]').onclick=async()=>{
        await supabase.rpc('respond_contact_request',{p_id:id,p_accept:false});
        await loadContactRequests(); renderList();
      };
      card.querySelector('[data-req-accept]').onclick=()=>{
        const opts=card.querySelector('[data-req-options]');
        opts.hidden=!opts.hidden;
      };
      card.querySelector('[data-req-share]').onclick=async(e)=>{
        e.target.disabled=true; e.target.textContent='Sharing…';
        const addr=card.querySelector(`input[name="addr-${id}"]:checked`).value;
        await supabase.rpc('respond_contact_request',{p_id:id,p_accept:true,
          p_phone:card.querySelector('[data-share-phone]').checked,
          p_email:card.querySelector('[data-share-email]').checked,
          p_address:addr||null});
        await loadContactRequests(); renderList();
      };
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

    const prio=n=>activeDeals[n.id]?3:(pendingRequests[n.id]?1:0);
    list = [...list].sort((a,b)=>prio(b)-prio(a));
    list.forEach(n=>{
      if(!n.show_pin || n.lat==null || n.lng==null) return; // in list, no pin
      const [jl, jg] = [n.lat, n.lng]; // already approximate from the server
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      const kind = (n.delivery_driver || (n.professions||[]).length) ? 'services' : 'neighbor';
      const place = [n.neighborhood, n.city, n.state].filter(Boolean).join(', ');
      const popup = `<div style="min-width:180px">
        <div style="display:flex;gap:8px;align-items:center">
          ${n.avatar_url?`<img src="${esc(n.avatar_url)}" style="width:40px;height:40px;border-radius:50%;object-fit:cover">`:''}
          <div><b>${esc(n.display_name)}</b>${place?`<div style="font-size:.8em;opacity:.75">${esc(place)}</div>`:''}</div>
        </div>
        ${profLine?professionsHtml(n.professions):'<div style="margin-top:6px;opacity:.75">Neighbor</div>'}        ${n.delivery_driver?'<div>🚗 Delivers for neighbors</div>':''}
        ${n.about?`<div style="margin-top:6px;font-size:.9em">${esc(n.about)}</div>`:''}
        <div style="margin-top:6px;font-size:.85em;opacity:.75">≈ ${n.distance.toFixed(1)} mi away</div>
      </div>`;
      const marker = L.marker([jl,jg], {icon: pinIcon(kind, n.avatar_url)}).addTo(map).bindPopup(popup + '<button class="btn sm primary" data-view-profile style="margin-top:8px">View profile</button>');
      marker.on('popupopen', e=>{
        const btn = e.popup.getElement().querySelector('[data-view-profile]');
        if(btn) btn.addEventListener('click', ()=>{ map.closePopup(); openNeighborProfile(n, me.id); });
      });
      neighborMarkers.push(marker);
    });

    root.querySelector('#neighborCount').textContent = `${list.length} neighbor${list.length===1?'':'s'} · within ${radiusMiles} mi`;
    root.querySelector('#neighborList').innerHTML = list.length ? list.map(n=>{
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      const _prices=(n.professions||[]).flatMap(p=>(p.services||[]).map(sv=>sv.price).filter(v=>v!=null)); const priceLine=_prices.length?`From $${Math.min(..._prices)}`:'';
      const reqId = pendingRequests[n.id];
      const del = pendingDeliveries[n.id];
      return `<div class="card ${activeDeals[n.id]?'kind-'+activeDeals[n.id][0].kind:reqId?'kind-contact':''}" data-neighbor-id="${n.id}" ${reqId?`data-contact-req="${reqId}"`:''} style="cursor:pointer" title="View profile">
        <div class="row between">
          <div><b>${esc(n.display_name)}</b>${(n.delivery_driver||profLine||priceLine)?`<div class="small muted">${[profLine, n.delivery_driver?'Delivers':'', priceLine].filter(Boolean).join(' · ')}</div>`:'<div class="small muted">Neighbor</div>'}</div>
          ${n.show_pin?`<span class="small muted">${n.distance.toFixed(1)} mi</span>`:'<span class="small muted">pin hidden</span>'}
        </div>
        ${(activeDeals[n.id]||[]).map(d=>`<div data-deal-prompt style="margin-top:8px">
          <div class="small" style="text-align:center;margin-bottom:6px">${esc(d.title)} · ${esc(d.status.replace(/_/g,' '))}${d.amount_cents?' · $'+(d.amount_cents/100).toFixed(2):''} · pay by ${esc(d.payment_method==='barter'?'trade':d.payment_method)}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:center">${dealActionsHtml(d, me.id, n.display_name, myRated)}</div>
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
        const n = allNeighbors.find(x=>x.id===card.dataset.neighborId);
        if(n) openNeighborProfile(n, me.id);
      });
    });
    wireContactRequestCards();
    const allActive = Object.values(activeDeals).flat();
    const nameMap={}; list.forEach(n=>nameMap[n.id]=n.display_name);
    wireDealActions(root, allActive, me.id, nameMap, async ()=>{ await loadContactRequests(); renderList(); });
  }

  root.querySelector('#neighborSearch').addEventListener('input', e=>{ searchTerm = e.target.value; renderList(); });

  root.querySelector('#locateBtn').addEventListener('click', ()=>{ map.setView(center, 13); });

  const priceBtn = root.querySelector('#priceFilterBtn');
  const popover = root.querySelector('#pricePopover');
  priceBtn.addEventListener('click', ()=>{ popover.hidden = !popover.hidden; });
  root.querySelector('#priceApply').addEventListener('click', ()=>{
    const minV = root.querySelector('#priceMin').value;
    const maxV = root.querySelector('#priceMax').value;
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
}
