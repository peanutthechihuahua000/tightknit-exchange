// Tightknit Exchange — automatic holiday themes.
// Accent colors + a greeting strip + gentle falling decorations only.
// Layout, buttons, and wording of the app itself never change.
// Members can turn it off in Me (checkbox next to Sign out, shown
// only while a holiday theme is active); choice is per-device.
//
// Schedule:
//   Christmas    Dec 1 – Jan 5   (except New Year, below)
//   New Year     Dec 31 & Jan 1  (fireworks + the new year number)
//   Valentine's  all of February (hearts & flowers)
//   Easter       all of April
//   Mother's Day the 7 days ending on the 2nd Sunday of May
//   USA          Jun 1 – Jul 4   (flags, eagles, fireworks)
//   Father's Day the 7 days ending on the 3rd Sunday of June
//                (takes priority over the USA theme that week)
//   Thanksgiving all of November (turkey, fall leaves, pumpkins)
// No Halloween, no pride theme.
//
// Preview any theme any time with ?holiday=christmas (or newyear,
// valentine, easter, mothers, fathers, usa, thanksgiving).

const THEMES = {
  christmas:    { label:'Christmas',     greeting:'Merry Christmas',        icons:'🌲 🍬 🍪 🌟 🐑', particle:'❄️' },
  newyear:      { label:'New Year',      greeting:'Happy New Year',       icons:'🎆 ✨ 🎇',       particle:'✨' },
  valentine:    { label:"Valentine's Day", greeting:"Happy Valentine's Day", icons:'💗 🌸 🌷 💗', particle:'🌸' },
  easter:       { label:'Easter',        greeting:'He is risen! Happy Easter', icons:'✝️ 🌅 🌷',  particle:'🌷' },
  mothers:      { label:"Mother's Day",  greeting:"Happy Mother's Day",   icons:'👩 💐 🌸',       particle:'🌸' },
  fathers:      { label:"Father's Day",  greeting:"Happy Father's Day",   icons:'👨 💪 🧢',       particle:'⭐' },
  usa:          { label:'Independence Day', greeting:'God bless America', icons:'🇺🇸 🦅 🎆',      particle:'⭐' },
  thanksgiving: { label:'Thanksgiving',  greeting:'Happy Thanksgiving',   icons:'🦃 🍂 🍁 🥧',    particle:'🍂' },
};

function nthSunday(year, month, n){ // month 0-based
  const first = new Date(year, month, 1);
  const offset = (7 - first.getDay()) % 7; // days to first Sunday
  return new Date(year, month, 1 + offset + (n - 1) * 7);
}
function sameDay(a, b){
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function inWeekEndingOn(now, day){ // the 7 days ending on `day`, inclusive
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 6);
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return now >= start && now < end;
}

export function currentHoliday(now = new Date()){
  try{
    const preview = new URLSearchParams(window.location.search).get('holiday');
    if(preview && THEMES[preview]) return preview;
  }catch(e){ /* no window (tests) */ }
  const m = now.getMonth(), d = now.getDate(), y = now.getFullYear();
  if((m === 11 && d === 31) || (m === 0 && d === 1)) return 'newyear';
  if(inWeekEndingOn(now, nthSunday(y, 5, 3))) return 'fathers'; // 3rd Sun June
  if(inWeekEndingOn(now, nthSunday(y, 4, 2))) return 'mothers'; // 2nd Sun May
  if((m === 11 && d >= 1) || (m === 0 && d >= 2 && d <= 5)) return 'christmas';
  if(m === 1) return 'valentine';
  if(m === 3) return 'easter';
  if(m === 5 || (m === 6 && d <= 4)) return 'usa';
  if(m === 10) return 'thanksgiving';
  return null;
}

export function holidayEnabled(){
  try{ return localStorage.getItem('tk_holiday_off') !== '1'; }catch(e){ return true; }
}
export function setHolidayEnabled(on){
  try{
    if(on) localStorage.removeItem('tk_holiday_off');
    else localStorage.setItem('tk_holiday_off', '1');
  }catch(e){ /* private mode: theme just stays as-is this visit */ }
  applyHolidayTheme();
}

// Checkbox shown next to Sign out in Me — only while a theme is active
// (it stays visible when unchecked so it can be turned back on).
export function holidayToggleHtml(){
  const id = currentHoliday();
  if(!id) return '';
  return `<label class="row small" style="gap:6px;cursor:pointer">
    <input type="checkbox" id="holidayThemeToggle" ${holidayEnabled() ? 'checked' : ''}>
    Holiday theme</label>`;
}
export function wireHolidayToggle(root){
  const box = root.querySelector('#holidayThemeToggle');
  if(box) box.addEventListener('change', ()=> setHolidayEnabled(box.checked));
}

function greetingFor(id, now){
  if(id === 'newyear'){
    const year = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
    return `${THEMES.newyear.greeting} ${year}!`;
  }
  return THEMES[id].greeting;
}

export function applyHolidayTheme(){
  const now = new Date();
  const id = currentHoliday(now);
  const on = !!id && holidayEnabled();
  document.body.dataset.holiday = on ? id : '';
  // Greeting strip under the header (or top of the sign-in screen).
  document.querySelectorAll('.holiday-strip').forEach(el => el.remove());
  // Falling decorations live on <body>, outside #app, so re-renders
  // don't restart them.
  let layer = document.getElementById('holidayParticles');
  if(!on){ if(layer) layer.remove(); return; }
  const t = THEMES[id];
  const strip = document.createElement('div');
  strip.className = 'holiday-strip';
  strip.innerHTML = `<span>${t.icons}</span><b>${greetingFor(id, now)}</b><span>${t.icons}</span>`;
  const header = document.querySelector('header.top');
  if(header) header.after(strip);
  else{
    const app = document.getElementById('app');
    if(app) app.prepend(strip);
  }
  if(!layer || layer.dataset.holiday !== id){
    if(layer) layer.remove();
    layer = document.createElement('div');
    layer.id = 'holidayParticles';
    layer.dataset.holiday = id;
    layer.setAttribute('aria-hidden', 'true');
    for(let i = 0; i < 16; i++){
      const s = document.createElement('span');
      s.textContent = t.particle;
      s.style.left = (i * 6.25 + (i % 3)) + '%';
      s.style.animationDuration = (9 + (i % 5) * 2.5) + 's';
      s.style.animationDelay = (-i * 1.7) + 's';
      s.style.fontSize = (11 + (i % 4) * 4) + 'px';
      layer.appendChild(s);
    }
    document.body.appendChild(layer);
  }
}
