import { describe, it, expect } from 'vitest';
import { xWeightedLength, fitForX, graphemeLength, fitGraphemes, fitChars, X_MAX, BLUESKY_MAX_GRAPHEMES, THREADS_MAX, X_URL_LENGTH } from '../src/text.ts';

describe('text fitting counts the way each platform counts', () => {
  it('a URL weighs 23 on X whatever its real length is', () => {
    const url = 'https://example.test/a-very-long-word-of-the-day-link';
    expect(xWeightedLength(url)).toBe(X_URL_LENGTH);
  });

  it('a non-Latin code point weighs 2 on X and one grapheme for Bluesky', () => {
    expect(xWeightedLength('字')).toBe(2);
    expect(graphemeLength('👨‍👩‍👧')).toBe(1); // one grapheme, several code points
    expect(xWeightedLength('👨‍👩‍👧')).toBeGreaterThan(graphemeLength('👨‍👩‍👧'));
  });

  it('fitting to X keeps a URL whole or drops it, never cuts it in the middle', () => {
    const url = 'https://example.test/a-very-long-word-of-the-day-link'; // 23 by X's count
    const text = `${'x'.repeat(260)} ${url}`; // over budget only because of the URL's real length
    const fitted = fitForX(text);
    expect(xWeightedLength(fitted)).toBeLessThanOrEqual(X_MAX);
    expect(fitted.includes('https://')).toBe(false); // the whole URL was dropped, not half of it
    expect(fitted.endsWith('…')).toBe(true);
  });

  it('Bluesky fits by grapheme, Threads by code point', () => {
    const long = '👨‍👩‍👧'.repeat(301);
    expect(graphemeLength(fitGraphemes(long))).toBeLessThanOrEqual(BLUESKY_MAX_GRAPHEMES);
    const cjk = '字'.repeat(501);
    expect(Array.from(fitChars(cjk)).length).toBeLessThanOrEqual(THREADS_MAX);
  });

  it('text that already fits is returned unchanged', () => {
    const ok = 'A short synthetic caption.';
    expect(fitForX(ok)).toBe(ok);
    expect(fitGraphemes(ok)).toBe(ok);
  });
});
