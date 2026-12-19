import { supabase } from './supabaseClient.js';
import { esc } from './auth.js';

const RADIUS_METERS = 3218; // ~2 miles — adjust to taste later
const DEFAULT_CENTER = [39.8283, -98.5795]; // center of the US, used only if we truly have no location yet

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

export function mapViewHtml(){
  return `<div class="wrap">
    <div class="row between"><h1>Map</h1><label class="row small"><input type="checkbox" id="showPinToggle"> Show my pin</label></div>
    <div id="map"></div>
    <p class="small muted" id="mapHint"></p>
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

  let center = (me.lat && me.lng) ? [me.lat, me.lng] : DEFAULT_CENTER;
  const map = L.map(root.querySelector('#map')).setView(center, me.lat?14:4);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  L.circle(center, {radius: RADIUS_METERS, color:'#2563eb', fillColor:'#2563eb', fillOpacity:.08}).addTo(map);

  const meMarker = L.marker(center, {draggable:true, title:'You'}).addTo(map).bindPopup('You (drag to correct your location)');
  meMarker.on('dragend', async ()=>{
    const {lat,lng} = meMarker.getLatLng();
    mapHint.textContent = 'Saving your location…';
    await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
    mapHint.textContent = 'Location updated.';
  });

  if(!me.lat || !me.lng){
    if(navigator.geolocation){
      mapHint.textContent = 'Finding your location…';
      navigator.geolocation.getCurrentPosition(async pos=>{
        const lat = pos.coords.latitude, lng = pos.coords.longitude;
        map.setView([lat,lng], 14);
        meMarker.setLatLng([lat,lng]);
        L.circle([lat,lng], {radius: RADIUS_METERS, color:'#2563eb', fillColor:'#2563eb', fillOpacity:.08}).addTo(map);
        await supabase.from('profiles').update({lat,lng}).eq('id', me.id);
        mapHint.textContent = 'Drag the pin anytime to correct it.';
      }, ()=>{
        mapHint.textContent = 'Could not get your location — drag the pin to set it manually.';
      });
    }else{
      mapHint.textContent = 'Your browser does not support location — drag the pin to set it manually.';
    }
  }

  const {data: neighbors, error} = await supabase.from('profiles')
    .select('id,display_name,neighborhood,professions,lat,lng,show_pin')
    .eq('show_pin', true).not('lat','is', null).neq('id', me.id);
  if(!error && neighbors){
    neighbors.forEach(n=>{
      const [jl, jg] = jitter(n.lat, n.lng, n.id);
      const profLine = (n.professions||[]).map(p=>esc(p.profession)).join(', ');
      L.marker([jl,jg]).addTo(map).bindPopup(
        `<b>${esc(n.display_name)}</b><br>${esc(n.neighborhood||'')}${profLine?'<br>'+profLine:''}`
      );
    });
  }
}
