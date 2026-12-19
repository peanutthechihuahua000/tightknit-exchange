import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';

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

export function mapViewHtml(){
  return `<div class="wrap">
    <div class="row between"><h1>Map</h1><label class="row small"><input type="checkbox" id="showPinToggle"> Show my pin on map</label></div>
    <div class="row" style="gap:12px">
      <input id="neighborSearch" placeholder="Search neighbors or professions" style="flex:1">
    </div>
    <div class="row" style="align-items:center;gap:10px;margin:8px 0">
      <span class="small muted" style="white-space:nowrap">Radius: <b id="radiusLabel"></b></span>
      <input type="range" id="radiusSlider" min="1" max="50" step="1" style="flex:1">
    </div>
    <div class="row small" style="gap:6px;margin-bottom:8px">
      <button class="btn sm on" data-filter="all">All</button>
      <button class="btn sm" data-filter="services">Offers services</button>
      <button class="btn sm" data-filter="neighbor">Neighbor</button>
    </div>
    <div id="map"></div>
    <p class="small muted" id="mapHint"></p>
    <h2 id="neighborCount" style="margin-top:18px"></h2>
    <div id="neighborList" class="stack"></div>
  </div>`;
}

export async function initMap(root, me, onProfileUpdated){
  const mapHint = root.querySelector('#mapHint');
  const showPinToggle = root.querySelector('#showPinToggle');
  showPinToggle.checked = !!me.show_pin;
  showPinToggle.addEventListener('change', async e=>{
    await supabase.from('profiles').update({show_pin:e.target.checked}).eq('id', me.id);
    onProfileUpdated();
  });

  let radiusMiles = me.radius_miles || 25;
  const radiusSlider = root.querySelector('#radiusSlider');
  const radiusLabel = root.querySelector('#radiusLabel');
  radiusSlider.value = radiusMiles;
  radiusLabel.textContent = radiusMiles + ' mi';

  let center = (me.lat && me.lng) ? [me.lat, me.lng] : DEFAULT_CENTER;
  const map = L.map(root.querySelector('#map')).setView(center, me.lat?11:4);

  const lightTiles = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
  const darkTiles = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
  const tileAttr = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
  L.tileLayer(isDark() ? darkTiles : lightTiles, { maxZoom: 19, attribution: tileAttr }).addTo(map);

  let radiusCircle = L.circle(center, {radius: radiusMiles*MILES_TO_METERS, color:'#2563eb', fillColor:'#2563eb', fillOpacity:.08}).addTo(map);

  const meMarker = L.marker(center, {draggable:true, title:'You'}).addTo(map).bindPopup('You (drag to correct your location)');
  meMarker.on('dragend', async ()=>{
    const {lat,lng} = meMarker.getLatLng();
    mapHint.textContent = 'Saving your location…';
    await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
    center = [lat,lng];
    radiusCircle.setLatLng(center);
    mapHint.textContent = 'Location updated.';
    loadNeighbors();
  });

  let saveTimer = null;
  radiusSlider.addEventListener('input', ()=>{
    radiusMiles = Number(radiusSlider.value);
    radiusLabel.textContent = radiusMiles + ' mi';
    radiusCircle.setRadius(radiusMiles*MILES_TO_METERS);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async ()=>{
      await supabase.from('profiles').update({radius_miles: radiusMiles}).eq('id', me.id);
      loadNeighbors();
    }, 500);
  });

  if(!me.lat || !me.lng){
    if(navigator.geolocation){
      mapHint.textContent = 'Finding your location…';
      navigator.geolocation.getCurrentPosition(async pos=>{
        const lat = pos.coords.latitude, lng = pos.coords.longitude;
        center = [lat,lng];
        map.setView(center, 11);
        meMarker.setLatLng(center);
        radiusCircle.setLatLng(center);
        await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
        mapHint.textContent = 'Drag the pin anytime to correct it.';
        loadNeighbors();
      }, ()=>{
        mapHint.textContent = 'Could not get your location — drag the pin to set it manually.';
      });
    }else{
      mapHint.textContent = 'Your browser does not support location — drag the pin to set it manually.';
    }
  }

  let allNeighbors = [];
  let neighborMarkers = [];
  let activeFilter = 'all';
  let searchTerm = '';

  async function loadNeighbors(){
    const {data: neighbors, error} = await supabase.from('profiles')
      .select('id,display_name,professions,delivery_driver,lat,lng,show_pin')
      .eq('show_pin', true).not('lat','is', null).neq('id', me.id);
    if(error || !neighbors){ allNeighbors = []; renderList(); return; }
    allNeighbors = neighbors
      .map(n=>({ ...n, distance: milesBetween(center[0], center[1], n.lat, n.lng) }))
      .filter(n=> n.distance <= radiusMiles)
      .sort((a,b)=> a.distance - b.distance);
    renderList();
  }

  function renderList(){
    neighborMarkers.forEach(m=>map.removeLayer(m));
    neighborMarkers = [];

    let list = allNeighbors;
    if(activeFilter === 'services') list = list.filter(n=> n.delivery_driver || (n.professions||[]).length);
    if(activeFilter === 'neighbor') list = list.filter(n=> !n.delivery_driver && !(n.professions||[]).length);
    if(searchTerm){
      const t = searchTerm.toLowerCase();
      list = list.filter(n=>
        (n.display_name||'').toLowerCase().includes(t) ||
        (n.professions||[]).some(p=>(p.profession||'').toLowerCase().includes(t))
      );
    }

    list.forEach(n=>{
      const [jl, jg] = jitter(n.lat, n.lng, n.id);
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      const marker = L.marker([jl,jg]).addTo(map).bindPopup(`<b>${esc(n.display_name)}</b>${profLine?'<br>'+profLine:''}`);
      neighborMarkers.push(marker);
    });

    root.querySelector('#neighborCount').textContent = `${list.length} neighbor${list.length===1?'':'s'} · within ${radiusMiles} mi`;
    root.querySelector('#neighborList').innerHTML = list.length ? list.map(n=>{
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      return `<div class="card row between">
        <div><b>${esc(n.display_name)}</b>${(n.delivery_driver||profLine)?`<div class="small muted">${[profLine, n.delivery_driver?'Delivers':''].filter(Boolean).join(' · ')}</div>`:'<div class="small muted">Neighbor</div>'}</div>
        <span class="small muted">${n.distance.toFixed(1)} mi</span>
      </div>`;
    }).join('') : '<div class="card muted">No neighbors in range yet.</div>';
  }

  root.querySelector('#neighborSearch').addEventListener('input', e=>{ searchTerm = e.target.value; renderList(); });
  root.querySelectorAll('[data-filter]').forEach(b=>b.addEventListener('click', ()=>{
    root.querySelectorAll('[data-filter]').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');
    activeFilter = b.dataset.filter;
    renderList();
  }));

  await loadNeighbors();
}
