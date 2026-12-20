// Tightknit Exchange — ads
// With the AdSense values in config.js left blank, this shows a clean
// "reserved for a sponsor" placeholder and never blocks the app.
// Once ADSENSE_CLIENT and a slot ID are filled in, real ads turn on
// automatically — no other file needs to change.
import { ADSENSE_CLIENT, ADSENSE_SLOT_BANNER, REWARDED_AD_UNIT_PATH } from './config.js';

function adsConfigured(slot){
  return Boolean(ADSENSE_CLIENT && slot);
}

function adUnitHtml(slot){
  return `<ins class="adsbygoogle" style="display:block;max-height:90px;overflow:hidden"
    data-ad-client="${ADSENSE_CLIENT}"
    data-ad-slot="${slot}"
    data-ad-format="auto"
    data-full-width-responsive="true"></ins>`;
}

export function adBannerHtml(){
  if(!adsConfigured(ADSENSE_SLOT_BANNER)){
    return `<div class="ad-banner"><div class="ad-placeholder">This space is reserved for a local sponsor.</div></div>`;
  }
  // Show the sponsor placeholder until Google actually fills the unit,
  // so an unfilled/pending-approval banner never leaves a tall blank gap.
  return `<div class="ad-banner"><div class="ad-placeholder" data-ad-waiting>This space is reserved for a local sponsor.</div><div data-ad-wrap hidden>${adUnitHtml(ADSENSE_SLOT_BANNER)}</div></div>`;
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
    units.forEach(unit=>{
      try{ (window.adsbygoogle = window.adsbygoogle || []).push({}); }catch(e){ /* one bad unit shouldn't break the page */ }
      // Swap placeholder -> real ad only when Google fills the unit.
      const banner = unit.closest('.ad-banner');
      if(!banner) return;
      const check = () => {
        if(unit.getAttribute('data-ad-status') === 'filled'){
          const wrap = banner.querySelector('[data-ad-wrap]');
          const waiting = banner.querySelector('[data-ad-waiting]');
          if(wrap) wrap.hidden = false;
          if(waiting) waiting.remove();
          return true;
        }
        return false;
      };
      if(!check()){
        const obs = new MutationObserver(()=>{ if(check()) obs.disconnect(); });
        obs.observe(unit, {attributes:true, attributeFilter:['data-ad-status']});
        setTimeout(()=>obs.disconnect(), 30000);
      }
    });
  }catch(e){
    // Ad script blocked or offline — leave the space empty, app keeps working.
  }
}

// "Watch an ad" gate for voluntary rewards (extra photos, highlight,
// extend a listing, add a video, or just supporting the ministry).
//
// IMPORTANT POLICY NOTE: rewards must use Google's rewarded ad format
// (Ad Manager), never a regular AdSense display ad -- incentivizing views
// of display ads can get the account banned. If REWARDED_AD_UNIT_PATH is
// set in config.js, this shows a real rewarded ad and only grants the
// reward when Google says it was earned. Until then it shows a local
// sponsor message with a short countdown so the features work for testing
// and local sponsors can fill the space.
//
// Resolves true if the reward was earned, false if they backed out.
export function showAdGate(reason){
  const rewardText = reason || 'Thanks for helping keep Tightknit Exchange free.';
  if(REWARDED_AD_UNIT_PATH) return showRewardedAd(rewardText);
  return showSponsorGate(rewardText);
}

function showSponsorGate(rewardText){
  return new Promise(resolve=>{
    const overlay = document.createElement('div');
    overlay.className = 'ad-gate-overlay';
    overlay.innerHTML = `<div class="ad-gate-card">
      <h2>📺 Watch a short ad</h2>
      <p class="small muted">${rewardText}</p>
      <div class="ad-gate-slot"><div class="ad-placeholder" style="min-height:120px">
        This space is reserved for a local sponsor.<br>
        <span class="small">Your business here — contact lightoftheworldinitiative@gmail.com</span>
      </div></div>
      <button class="btn primary" type="button" data-act="ad-continue" disabled>Please wait 5…</button>
      <button class="btn" type="button" data-act="ad-cancel">Not now</button>
    </div>`;
    document.body.appendChild(overlay);
    const continueBtn = overlay.querySelector('[data-act=ad-continue]');
    let left = 5;
    const timer = setInterval(()=>{
      left -= 1;
      if(left <= 0){
        clearInterval(timer);
        continueBtn.textContent = 'Posting…';
        overlay.remove();
        resolve(true);
      } else {
        continueBtn.textContent = `Please wait ${left}…`;
      }
    }, 1000);
    continueBtn.addEventListener('click', ()=>{ clearInterval(timer); overlay.remove(); resolve(true); });
    overlay.querySelector('[data-act=ad-cancel]').addEventListener('click', ()=>{ clearInterval(timer); overlay.remove(); resolve(false); });
  });
}

// Real Google rewarded ad via Google Publisher Tag (Ad Manager).
function showRewardedAd(rewardText){
  return new Promise(resolve=>{
    const load = () => new Promise((res, rej)=>{
      if(window.googletag && window.googletag.apiReady) return res();
      const s = document.createElement('script');
      s.async = true;
      s.src = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';
      s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
    load().then(()=>{
      window.googletag = window.googletag || { cmd: [] };
      googletag.cmd.push(()=>{
        const slot = googletag.defineOutOfPageSlot(
          REWARDED_AD_UNIT_PATH,
          googletag.enums.OutOfPageFormat.REWARDED
        );
        if(!slot){ resolve(false); return; }
        slot.addService(googletag.pubads());
        let granted = false;
        googletag.pubads().addEventListener('rewardedSlotReady', event=>{
          if(event.slot !== slot) return;
          if(confirm(rewardText + '\n\nWatch a short ad now?')){
            event.makeRewardedVisible();
          } else {
            googletag.destroySlots([slot]);
            resolve(false);
          }
        });
        googletag.pubads().addEventListener('rewardedSlotGranted', event=>{
          if(event.slot === slot) granted = true;
        });
        googletag.pubads().addEventListener('rewardedSlotClosed', event=>{
          if(event.slot !== slot) return;
          googletag.destroySlots([slot]);
          resolve(granted);
        });
        googletag.enableServices();
        googletag.display(slot);
        // If no rewarded ad is available, don't trap the user.
        setTimeout(()=>{ if(!granted){ try{ googletag.destroySlots([slot]); }catch(e){} resolve(false); } }, 15000);
      });
    }).catch(()=>resolve(false));
  });
}
