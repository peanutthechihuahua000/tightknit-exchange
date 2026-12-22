// Auto-translation: follows the phone/browser language, with a globe
// picker in the header to change it. Uses Google Translate's page widget;
// the choice is remembered on this device.
const LANGS = [
  ['en','English'],['es','Español'],['pt','Português'],['fr','Français'],
  ['de','Deutsch'],['it','Italiano'],['nl','Nederlands'],['pl','Polski'],
  ['ru','Русский'],['uk','Українська'],['ar','العربية'],['hi','हिन्दी'],
  ['bn','বাংলা'],['ur','اردو'],['zh-CN','中文 (简体)'],['zh-TW','中文 (繁體)'],
  ['ja','日本語'],['ko','한국어'],['vi','Tiếng Việt'],['tl','Tagalog'],
  ['th','ไทย'],['id','Bahasa Indonesia'],['tr','Türkçe'],['fa','فارسی'],
  ['he','עברית'],['el','Ελληνικά'],['sv','Svenska'],['da','Dansk'],
  ['fi','Suomi'],['no','Norsk'],['cs','Čeština'],['ro','Română'],
  ['hu','Magyar'],['sw','Kiswahili'],['am','አማርኛ'],['ht','Kreyòl']
];
const KEY = 'tightknit-lang';
// Google's widget uses the old code for Hebrew.
const googleCode = c => c==='he' ? 'iw' : c;

function deviceLang(){
  const raw = (navigator.language || 'en').toLowerCase();
  if(raw.startsWith('zh-tw') || raw.startsWith('zh-hk')) return 'zh-TW';
  if(raw.startsWith('zh')) return 'zh-CN';
  const base = raw.split('-')[0];
  return LANGS.some(([c])=>c===base) ? base : 'en';
}
export function currentLang(){
  try{ return localStorage.getItem(KEY) || deviceLang(); }catch(e){ return deviceLang(); }
}
function setCookie(lang){
  const past='Thu, 01 Jan 1970 00:00:00 GMT';
  // Clear every variant first - a leftover domain cookie (e.g. /en/es)
  // otherwise wins over the new choice and the page stays Spanish.
  document.cookie=`googtrans=; expires=${past}; path=/`;
  document.cookie=`googtrans=; expires=${past}; path=/; domain=${location.hostname}`;
  document.cookie=`googtrans=; expires=${past}; path=/; domain=.${location.hostname}`;
  const parts=location.hostname.split('.');
  if(parts.length>2) document.cookie=`googtrans=; expires=${past}; path=/; domain=.${parts.slice(1).join('.')}`;
  if(lang!=='en'){
    document.cookie=`googtrans=/en/${googleCode(lang)}; expires=Fri, 31 Dec 9999 23:59:59 GMT; path=/`;
  }
}
export function initTranslate(){
  const lang = currentLang();
  document.documentElement.lang = lang;
  if(lang==='en'){ setCookie('en'); return; }
  setCookie(lang);
  if(!document.getElementById('google_translate_element')){
    const div=document.createElement('div');
    div.id='google_translate_element'; div.style.display='none';
    document.body.appendChild(div);
  }
  window.googleTranslateElementInit = ()=>{
    new window.google.translate.TranslateElement(
      {pageLanguage:'en', includedLanguages: LANGS.map(([c])=>googleCode(c)).join(','), autoDisplay:false},
      'google_translate_element');
    // Drive Google's own dropdown directly - the cookie alone can
    // stick on the first language picked (Spanish) and ignore later ones.
    let tries=0;
    const drive=()=>{
      const combo=document.querySelector('.goog-te-combo');
      if(combo){
        // Force a real change even if Google already thinks it is on
        // this language while showing the old one.
        combo.value='';
        combo.dispatchEvent(new Event('change'));
        setTimeout(()=>{
          combo.value=googleCode(lang);
          combo.dispatchEvent(new Event('change'));
        },350);
        return;
      }
      if(++tries<40) setTimeout(drive,250);
    };
    drive();
  };
  if(!document.querySelector('script[data-gtranslate]')){
    const s=document.createElement('script');
    s.src='https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    s.dataset.gtranslate='1';
    document.head.appendChild(s);
  }
}
export function langPickerHtml(){
  const cur = currentLang();
  return `<label class="notranslate lang-picker" title="Language">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
    <select id="langPicker" aria-label="Language">
      ${LANGS.map(([c,name])=>`<option value="${c}"${c===cur?' selected':''}>${name}</option>`).join('')}
    </select></label>`;
}
export function wireLangPicker(){
  const sel=document.getElementById('langPicker');
  if(!sel) return;
  sel.addEventListener('change', ()=>{
    try{ localStorage.setItem(KEY, sel.value); }catch(e){}
    setCookie(sel.value);
    location.reload();
  });
}
