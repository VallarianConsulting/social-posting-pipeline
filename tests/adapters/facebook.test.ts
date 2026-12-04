import { describe, it, expect } from 'vitest';
import { makeFacebookAdapter } from '../../src/adapters/facebook.ts';
import { loadFixture, recorded, sameCalls } from '../helpers/fixture.ts';

const ENV = { FB_PAGE_ID: 'pg-1', FB_ACCESS_TOKEN: 'fbtoken' };

describe('Facebook adapter', () => {
  it('posts an image through photos and reads the object back', async () => {
    const f = loadFixture('facebook');
    const r = recorded(f);
    const adapter = makeFacebookAdapter(ENV);
    const result = await adapter.post({ text: 'caption', imageUrl: 'https://example.test/image/p-1.png' }, r.fetcher);
    expect(result.ok).toBe(true);
    expect(result.id).toBe('fb-1');
    expect((await adapter.readBack('fb-1', r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('text-only goes to feed, not photos', async () => {
    const f = loadFixture('facebook-feed');
    const r = recorded(f);
    const adapter = makeFacebookAdapter(ENV);
    const result = await adapter.post({ text: 'just text' }, r.fetcher);
    expect(result.ok).toBe(true);
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('partial credentials are not credentials', () => {
    expect(makeFacebookAdapter({ FB_PAGE_ID: 'pg-1' }).enabled()).toBe(false);
  });
});
