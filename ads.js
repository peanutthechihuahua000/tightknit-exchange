// Tightknit Exchange — ads
// With the AdSense values in config.js left blank, this shows a clean
// "reserved for a sponsor" placeholder and never blocks the app.
// Once ADSENSE_CLIENT and a slot ID are filled in, real ads turn on
// automatically — no other file needs to change.
import { ADSENSE_CLIENT, ADSENSE_SLOT_BANNER, ADSENSE_SLOT_GATE } from './config.js';

function adsConfigured(slot){
  return Boolean(ADSENSE_CLIENT && slot);
}

function adUnitHtml(slot){
  return `<ins class="adsbygoogle" style="display:block"
    data-ad-client="${ADSENSE_CLIENT}"
    data-ad-slot="${slot}"
    data-ad-format="auto"
    data-full-width-responsive="true"></ins>`;
}

export function adBannerHtml(){
  if(!adsConfigured(ADSENSE_SLOT_BANNER)){
    return `<div class="ad-banner"><div class="ad-placeholder">This space is reserved for a local sponsor.</div></div>`;
  }
  return `<div class="ad-banner">${adUnitHtml(ADSENSE_SLOT_BANNER)}</div>`;
}

let scriptPromise = null;
function loadAdSenseScript(){
  if(scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject)=>{
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADSENSE_CLIENT);
    s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return scriptPromise;
}

// Call after any HTML containing ad units has been put on the page.
// Safe to call when ads are not configured — it just does nothing.
export async function renderQueuedAds(root){
  if(!ADSENSE_CLIENT) return;
  const scope = root || document;
  const units = scope.querySelectorAll('ins.adsbygoogle:not([data-adsbygoogle-status])');
  if(!units.length) return;
  try{
    await loadAdSenseScript();
    units.forEach(()=>{
      try{ (window.adsbygoogle = window.adsbygoogle || []).push({}); }catch(e){ /* one bad unit shouldn't break the page */ }
    });
  }catch(e){
    // Ad script blocked or offline — leave the space empty, app keeps working.
  }
}

// "Watch an ad to unlock" gate. Resolves true when the visitor may
// continue. With no ads configured there is nothing to watch, so it
// lets them straight through instead of blocking on a placeholder.
export function showAdGate(){
  if(!adsConfigured(ADSENSE_SLOT_GATE)) return Promise.resolve(true);
  return new Promise(resolve=>{
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card">
      <h2>One quick ad</h2>
      <p class="small muted">Watching this helps keep Tightknit Exchange free.</p>
      <div class="ad-gate-slot">${adUnitHtml(ADSENSE_SLOT_GATE)}</div>
      <button class="btn primary" type="button" data-act="ad-continue" disabled>Please wait…</button>
      <button class="btn" type="button" data-act="ad-cancel">Not now</button>
    </div>`;
    document.body.appendChild(overlay);
    renderQueuedAds(overlay);
    const continueBtn = overlay.querySelector('[data-act=ad-continue]');
    // AdSense display ads have no "finished watching" event, so enable
    // Continue after a short wait rather than trapping the visitor.
    setTimeout(()=>{ continueBtn.disabled = false; continueBtn.textContent = 'Continue'; }, 5000);
    continueBtn.addEventListener('click', ()=>{ overlay.remove(); resolve(true); });
    overlay.querySelector('[data-act=ad-cancel]').addEventListener('click', ()=>{ overlay.remove(); resolve(false); });
  });
}
