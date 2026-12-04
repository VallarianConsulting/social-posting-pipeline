/**
 * Per-platform text fitting. Pure functions, no I/O.
 *
 * The limits are named constants because a limit is a fact about a platform, not a number in a
 * function: X counts a URL as 23 characters (t.co wrapping) and weighs non-Latin code points as 2,
 * Bluesky counts graphemes, Threads counts code points. Where a limit is not stated by the platform's
 * own documentation it is marked as unverified rather than presented as fact.
 */

const URL_RE = /https?:\/\/[^\s]+/g;
const ELLIPSIS = '…';

/** X counts every URL as this many characters. */
export const X_URL_LENGTH = 23;
export const X_MAX = 280;
export const BLUESKY_MAX_GRAPHEMES = 300;
export const THREADS_MAX = 500;
/** Instagram caption cap. UNVERIFIED: Meta's content-publishing doc states no limit; 2,200 is the in-app figure. */
export const INSTAGRAM_MAX = 2200;

/** X's weighted code point: Latin-ish ranges weigh 1, everything else (emoji, CJK) weighs 2. */
function xCodePointWeight(cp: number): number {
  if (cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247)) return 1;
  return 2;
}

/** Length of `text` the way X counts it. */
export function xWeightedLength(text: string): number {
  let total = 0;
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    total += plainWeight(text.slice(last, m.index ?? 0));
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

/** Fit to X's budget. A URL is kept whole or dropped, never cut in the middle of it. */
export function fitForX(text: string, max = X_MAX): string {
  if (xWeightedLength(text) <= max) return text;
  const pieces: string[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    if ((m.index ?? 0) > last) pieces.push(...Array.from(text.slice(last, m.index)));
    pieces.push(m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  if (last < text.length) pieces.push(...Array.from(text.slice(last)));

  const budget = max - plainWeight(ELLIPSIS);
  let out = '';
  for (const p of pieces) {
    const next = out + p;
    if (xWeightedLength(next) > budget) break;
    out = next;
  }
  return trimTail(out) + ELLIPSIS;
}

function graphemes(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (!Seg) return Array.from(text);
  return Array.from(new Seg('en', { granularity: 'grapheme' }).segment(text), (s) => s.segment);
}

export function graphemeLength(text: string): number {
  return graphemes(text).length;
}

/** Fit to a grapheme budget (Bluesky). Counting code points here would send a family emoji as several. */
export function fitGraphemes(text: string, max = BLUESKY_MAX_GRAPHEMES): string {
  const g = graphemes(text);
  if (g.length <= max) return text;
  return trimTail(g.slice(0, max - 1).join('')) + ELLIPSIS;
}

/** Fit to a code point budget (Threads, and Instagram's caption). */
export function fitChars(text: string, max = THREADS_MAX): string {
  const cps = Array.from(text);
  if (cps.length <= max) return text;
  return trimTail(cps.slice(0, max - 1).join('')) + ELLIPSIS;
}

export function fitInstagram(text: string, max = INSTAGRAM_MAX): string {
  return fitChars(text, max);
}

function trimTail(s: string): string {
  return s.replace(/[\s,;:\-–—]+$/u, '');
}
