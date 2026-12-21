// ====== FILL THESE IN ======
// Go to your Supabase project -> Settings -> API
// "Project URL" goes here:
export const SUPABASE_URL = "https://dfheiiptfmweitemyoqq.supabase.co";
// Your "publishable" key goes here (Supabase's newer name for what used to
// be called the "anon public" key). This key is MEANT to be public — your
// data is protected by the Row Level Security rules in schema.sql, not by
// keeping this key secret.
// NEVER put the "secret" key (sb_secret_...) in this file or anywhere in
// the app's code — that one can read and change everything, bypassing all
// the security rules, and must never reach the browser.
export const SUPABASE_ANON_KEY = "sb_publishable_qUAr5vw6FT2mJXIS1jhccA_KQJSVOqQ";

// ====== ADS (optional) ======
// Leave these blank for now — the ad banner and "watch an ad" unlock will
// show a clean "reserved for a sponsor" placeholder instead of breaking.
// Once you've signed up for Google AdSense (https://adsense.google.com, free)
// and been approved, fill these in and the real ads turn on automatically —
// no other file needs to change:
//   ADSENSE_CLIENT  = your Publisher ID, looks like "ca-pub-1234567890123456"
//   ADSENSE_SLOT_BANNER = the ad unit ID for the banner under the header
//   ADSENSE_SLOT_GATE   = the ad unit ID for the "watch an ad to unlock" screen
//                         (can reuse ADSENSE_SLOT_BANNER's value if you only want one ad unit)
export const ADSENSE_CLIENT = "ca-pub-5754205536975446";
export const ADSENSE_SLOT_BANNER = "4090078657";
export const ADSENSE_SLOT_GATE = "";

// Rewarded ads ("watch an ad to unlock X") are a different Google product
// from the banner: they run through Google Ad Manager's rewarded format,
// NOT an AdSense display slot. Putting a regular display ad behind a
// reward can get the AdSense account banned. Once the Ad Manager rewarded
// unit exists, put its path here (looks like "/1234567/tightknit-rewarded").
// Until then, the watch-an-ad buttons show a local sponsor message so the
// features still work and can be tested.
export const REWARDED_AD_UNIT_PATH = "";

// Stripe publishable key (safe to be public). TEST key for now —
// swap to pk_live_... when payments go live.
export const STRIPE_PUBLISHABLE_KEY = "pk_live_51Uos9J03qMWAtooCJ8KXADWjLxbmUxnn5BOcPl3Wz0HVdvrQidfxlLfLXRY9y3PZ6hgXRHDGDgANfB4I7CL7AfrC00uTwgeq0A";

// Web push VAPID public key (safe to be public). Generate a key pair once
// (see PUSH-SETUP.txt), paste the PUBLIC key here, private key goes ONLY
// in Supabase Edge Function secrets as VAPID_PRIVATE_KEY. Blank = off.
export const VAPID_PUBLIC_KEY = "BOWgQSyM4Or1NuVkBo-rOLy3jN2P9LPdQSKxkVH7ikVCBgIPGCXIZp4xb6b_z_RJxJCqXc9hqzVeTRXOai4bjF0";
