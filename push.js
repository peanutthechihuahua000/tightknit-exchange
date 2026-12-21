import { supabase } from './supabaseClient.js';
import { VAPID_PUBLIC_KEY } from './config.js';

function urlB64ToUint8(base64){
  const pad='='.repeat((4-base64.length%4)%4);
  const raw=atob((base64+pad).replace(/-/g,'+').replace(/_/g,'/'));
  return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
}
export function pushHtml(){
  return `<div class="wrap"><details class="card" open><summary><b>Notifications</b></summary>
  <div class="stack" style="margin-top:10px">
  <button class="btn primary" id="pushBtn" type="button">Turn on notifications</button>
  <div class="small muted" id="pushStatus"></div></div></details></div>`;
}
export async function wirePush(root, userId){
  const btn=root.querySelector('#pushBtn'), st=root.querySelector('#pushStatus');
  if(!btn) return;
  if(!('serviceWorker' in navigator)||!('PushManager' in window)){ btn.disabled=true; st.textContent='Not supported on this browser. On iPhone, add Tightknit to Home Screen first.'; return; }
  if(!VAPID_PUBLIC_KEY){ btn.disabled=true; st.textContent='Coming soon.'; return; }
  const reg=await navigator.serviceWorker.ready;
  const existing=await reg.pushManager.getSubscription();
  if(existing && Notification.permission==='granted'){ btn.textContent='Notifications on — tap to turn off'; }
  btn.onclick=async()=>{
    btn.disabled=true;
    try{
      const sub=await reg.pushManager.getSubscription();
      if(sub){ await supabase.from('push_subscriptions').delete().eq('endpoint',sub.endpoint); await sub.unsubscribe(); btn.textContent='Turn on notifications'; st.textContent='Off.'; return; }
      const perm=await Notification.requestPermission();
      if(perm!=='granted'){ st.textContent='Blocked in browser settings.'; return; }
      const s=await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:urlB64ToUint8(VAPID_PUBLIC_KEY)});
      const j=s.toJSON();
      const {error}=await supabase.from('push_subscriptions').upsert({user_id:userId,endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth},{onConflict:'endpoint'});
      if(error) throw error;
      btn.textContent='Notifications on — tap to turn off'; st.textContent='On.';
    }catch(e){ st.textContent='Could not turn on. Try again.'; }
    finally{ btn.disabled=false; }
  };
}
