// Per-platform text fitting for the social poster (POL 1465).
// Pure functions, no I/O.

const URL_RE = /https?:\/\/[^\s]+/g;
const ELLIPSIS = '…';

/** X counts every URL as 23 characters (t.co wrapping). */
export const X_URL_LENGTH = 23;
export const X_MAX = 280;
export const BLUESKY_MAX_GRAPHEMES = 300;
export const THREADS_MAX = 500;
/** Instagram caption cap. UNVERIFIED: Meta's content-publishing doc does not state a limit; 2,200 is the widely cited in-app limit. */
export const INSTAGRAM_MAX = 2200;

/** X weighted code point: Latin-ish ranges weigh 1, everything else (emoji, CJK) weighs 2. */
function xCodePointWeight(cp: number): number {
  if (cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247)) {
    return 1;
  }
  return 2;
}

/** Length of `text` the way X counts it: URLs = 23, emoji/CJK = 2, else 1. */
export function xWeightedLength(text: string): number {
  let total = 0;
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    total += plainWeight(text.slice(last, m.index));
    total += X_URL_LENGTH;
    last = (m.index ?? 0) + m[0].length;
  }
  return total + plainWeight(text.slice(last));
}

function plainWeight(s: string): number {
  let w = 0;
  for (const ch of s) w += xCodePointWeight(ch.codePointAt(0) as number);
  return w;
}

/** Fit text to X's 280 budget. URLs are kept whole or dropped, never cut mid-URL. */
export function fitForX(text: string, max = X_MAX): string {
  if (xWeightedLength(text) <= max) return text;
  // Tokenise into [text|url] pieces so a URL is never split.
  const pieces: string[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    if ((m.index ?? 0) > last) pieces.push(...splitChars(text.slice(last, m.index)));
    pieces.push(m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  if (last < text.length) pieces.push(...splitChars(text.slice(last)));

  const budget = max - plainWeight(ELLIPSIS);
  let out = '';
  for (const p of pieces) {
    const next = out + p;
    if (xWeightedLength(next) > budget) break;
    out = next;
  }
  return trimTail(out) + ELLIPSIS;
}

function splitChars(s: string): string[] {
  return Array.from(s);
}

function trimTail(s: string): string {
  return s.replace(/[\s,;:\-–—]+$/u, '');
}

function graphemes(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (!Seg) return Array.from(text);
  return Array.from(new Seg('en', { granularity: 'grapheme' }).segment(text), (s) => s.segment);
}

export function graphemeLength(text: string): number {
  return graphemes(text).length;
}

/** Fit text to a grapheme budget (Bluesky: 300). */
export function fitGraphemes(text: string, max = BLUESKY_MAX_GRAPHEMES): string {
  const g = graphemes(text);
  if (g.length <= max) return text;
  return trimTail(g.slice(0, max - 1).join('')) + ELLIPSIS;
}

/** Fit text to a code point budget (Threads: 500). */
export function fitChars(text: string, max = THREADS_MAX): string {
  const cps = Array.from(text);
  if (cps.length <= max) return text;
  return trimTail(cps.slice(0, max - 1).join('')) + ELLIPSIS;
}

/** Fit text to Instagram's caption budget (code points). */
export function fitInstagram(text: string, max = INSTAGRAM_MAX): string {
  return fitChars(text, max);
}
