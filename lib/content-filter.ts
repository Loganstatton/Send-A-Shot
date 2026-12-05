// Text people publish on NEXT — names, bios, posts, comments, Takes, league names, Artist applications — is checked
// here before it's saved (Apple's App Review guideline 1.2 asks apps with user content to filter objectionable
// material, alongside reporting and blocking, which lib/profile-social.ts has). It catches slurs and direct harassment
// such as "kill yourself", including common disguises (l33t spelling, repeated letters, spacing like "k y s").
// Ordinary swearing is allowed: it's a music app. Anything that gets through can still be reported, and staff remove it.

// Kept short and severe on purpose: a long list blocks innocent words; reports and staff catch the rest.
const SLURS = [
  'nigger', 'nigga', 'niggas', 'niggers', 'chink', 'chinks', 'gook', 'gooks', 'spic', 'spics', 'wetback', 'wetbacks', 'kike', 'kikes',
  'beaner', 'beaners', 'raghead', 'ragheads', 'towelhead', 'sandnigger', 'coon', 'coons', 'jigaboo', 'porchmonkey',
  'faggot', 'faggots', 'fag', 'fags', 'dyke', 'dykes', 'tranny', 'trannies', 'retard', 'retards', 'retarded',
];
const PHRASES = ['kill yourself', 'kill urself', 'kys', 'hang yourself', 'neck yourself', 'rape you', 'i will rape', 'i will kill you'];

// Undo the usual disguises: case, accents, digits and symbols standing in for letters, and letters repeated for effect.
function normalize(text: string): string {
  return text
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[0@](?=[a-z0-9@$!|]*[a-z])/g, 'o').replace(/[1!|](?=[a-z0-9@$!|]*[a-z])/g, 'i')   // a symbol counts as a letter only inside a word, so "!!" stays punctuation
    .replace(/3/g, 'e').replace(/4/g, 'a').replace(/5|\$/g, 's').replace(/7/g, 't').replace(/8/g, 'b')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1');
}

const words = (text: string) => normalize(text).split(/\s+/).filter(Boolean);
// Each slur as a whole-word pattern where any letter may be stretched ("faaaggot") but a double letter stays at least
// double, so "fagot"-style squeezing can't turn innocent words (Niger) into matches.
const SLUR_RES = SLURS.map((w) => new RegExp(`^${w.replace(/(.)\1*/g, (run) => `${run[0]}{${run.length},}`)}$`));
const isSlur = (w: string) => SLUR_RES.some((re) => re.test(w));

function hasSlur(ws: string[]): boolean {
  if (ws.some(isSlur)) return true;
  // Spaced out a letter at a time ("f a g g o t"): join runs of single letters and check again.
  const joined: string[] = [];
  let run = '';
  for (const w of ws) {
    if (w.length === 1) run += w;
    else { if (run.length > 1) joined.push(run); run = ''; }
  }
  if (run.length > 1) joined.push(run);
  return joined.some((j) => isSlur(j) || PHRASES.some((p) => !p.includes(' ') && j === p));
}

function hasPhrase(ws: string[]): boolean {
  const flat = ` ${ws.join(' ')} `;
  const spacedLetters = ` ${ws.join('')} `;
  return PHRASES.some((p) => flat.includes(` ${p} `) || (!p.includes(' ') && spacedLetters.trim() === p));
}

export type FilterResult = { ok: true } | { ok: false; error: string };

export function checkText(text: string | null | undefined, what = 'That'): FilterResult {
  if (!text) return { ok: true };
  const ws = words(text);
  if (hasSlur(ws) || hasPhrase(ws)) {
    return { ok: false, error: `${what} includes language that isn’t allowed on NEXT (slurs or harassment). Please change it.` };
  }
  return { ok: true };
}
