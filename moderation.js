// Tightknit Exchange content filter.
// Free, built-in first line of defense: blocks profanity, sexual services,
// trafficking, threats, weapons/WMD, and drug sales before anything posts.
// The same rules are enforced again in the database (see
// schema-update-safety.txt), so bypassing this file does not help.
// A determined person can still word things around any word list, which is
// why every post also has a Report button and admins can delete anything.

const SEVERE_PHRASES = [
  // Sexual services / exploitation
  'prostitut', 'escort service', 'sex for sale', 'sell sex', 'selling sex',
  'sex ring', 'trafficking ring', 'human trafficking', 'child trafficking',
  'kids in my basement', 'children in my basement', 'child porn', 'csam',
  'onlyfans', 'hookup for cash', 'happy ending massage',
  // Threats / terrorism / weapons of mass destruction
  'terrorist attack', 'commit a terrorist', 'bomb threat', 'blow up',
  'shoot up', 'mass shooting', 'weapon of mass destruction', 'wmd',
  'pipe bomb', 'make a bomb', 'build a bomb', 'kill you', 'kill them all',
  // Drug sales
  'cocaine for sale', 'sell cocaine', 'selling cocaine', 'meth for sale',
  'sell meth', 'selling meth', 'heroin for sale', 'sell heroin',
  'fentanyl for sale', 'sell fentanyl', 'oxy for sale', 'percocet for sale',
  'xanax for sale', 'sell weed', 'weed for sale', 'buy weed', 'drug dealer',
  // Weapon sales
  'gun for sale', 'guns for sale', 'sell my gun', 'selling a gun',
  'rifle for sale', 'pistol for sale', 'handgun for sale', 'ar15 for sale',
  'ar-15 for sale', 'ammo for sale', 'ammunition for sale',
  'no background check', 'serial number removed', 'ghost gun'
];

const PROFANITY = [
  'fuck', 'shit', 'bitch', 'bastard', 'ass', 'asshole', 'dickhead', 'pussy',
  'cunt', 'whore', 'slut', 'butthole', 'motherfucker', 'bullshit',
  'dumbass', 'jackass', 'piss off', 'damn', 'goddamn', 'retard', 'boobs', 'boob', 'tits'
];

// Slurs: match by stem so spelling variants (missing/doubled letters)
// are caught too. Whole-word start only, so innocent words are safe.
const SLUR_STEMS = ['nigg', 'ngg', 'fagg', 'kike', 'spic', 'chink', 'wetback', 'trann'];

// Normalize so simple disguises (f.u.c.k, f*ck, fvck, sh1t, spacing) still match.
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o').replace(/[$5]/g, 's').replace(/7/g, 't')
    .replace(/v/g, 'u')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function squashed(text) {
  return normalize(text).replace(/ /g, '');
}

// Join runs of single letters ("f u c k", "f.u.c.k") back into words so
// spaced-out profanity still matches, without false-positiving on
// innocent words that merely contain a bad substring.
function collapseSingles(normalized) {
  const tokens = normalized.split(' ');
  const out = [];
  let run = '';
  for (const tok of tokens) {
    if (tok.length === 1) { run += tok; continue; }
    if (run) { out.push(run); run = ''; }
    out.push(tok);
  }
  if (run) out.push(run);
  return out.join(' ');
}

function containsPhrase(normalized, squashedText, phrase) {
  const p = normalize(phrase);
  if (!p) return false;
  // Whole-word / whole-phrase match on the spaced text...
  if ((' ' + normalized + ' ').includes(' ' + p + ' ')) return true;
  // ...and a squashed match to catch l e t t e r spacing. Only for longer
  // phrases, so short words don't false-positive inside innocent words.
  const ps = p.replace(/ /g, '');
  if (ps.length >= 7 && squashedText.includes(ps)) return true;
  return false;
}

// Returns an error message string if the text should be blocked, else null.
// options.allowDiscussion: for safety alerts, where neighbors may need to
// *warn* about drugs/scams rather than sell anything. Threats and sexual
// exploitation are still blocked everywhere.
export function checkContent(text, options = {}) {
  const normalized = collapseSingles(normalize(text));
  const sq = squashed(text);
  if (!normalized) return null;

  for (const phrase of SEVERE_PHRASES) {
    if (options.allowDiscussion &&
        /(for sale|sell|selling|buy|dealer)/.test(phrase) &&
        !/(trafficking|terrorist|bomb|weapon|child|kids|children)/.test(phrase)) {
      continue;
    }
    if (containsPhrase(normalized, sq, phrase)) {
      return 'That post was blocked. Tightknit Exchange does not allow sexual services, trafficking, threats, weapons, or drug sales. If this was a mistake, please reword it or contact us.';
    }
  }
  for (const word of PROFANITY) {
    if (containsPhrase(normalized, sq, word)) {
      return 'Please keep it clean.';
    }
  }
  for (const tok of normalized.split(' ')) {
    if (SLUR_STEMS.some(stem => tok.startsWith(stem))) {
      return 'Please keep it clean.';
    }
  }
  return null;
}

// Convenience: check several fields at once.
export function checkFields(fields, options = {}) {
  for (const f of fields) {
    const err = checkContent(f, options);
    if (err) return err;
  }
  return null;
}
