import { describe, it, expect } from 'vitest';
import { makeInstagramAdapter } from '../../src/adapters/instagram.ts';
import { loadFixture, recorded, sameCalls } from '../helpers/fixture.ts';

const ENV = { IG_USER_ID: 'ig-1', IG_ACCESS_TOKEN: 'igtoken', IG_DIRECT_POST_ENABLED: 'true' };
const NO_SLEEP = async (_ms: number) => {};

describe('Instagram adapter', () => {
  it('container, wait for FINISHED, publish, then read back', async () => {
    const f = loadFixture('instagram');
    const r = recorded(f);
    const adapter = makeInstagramAdapter(ENV, { sleep: NO_SLEEP });
    const result = await adapter.post({ text: 'caption', imageUrl: 'https://example.test/image/p-1.png' }, r.fetcher);
    expect(result.ok).toBe(true);
    expect(result.id).toBe('ig-1');
    expect((await adapter.readBack('ig-1', r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('has no text-only post: no image means no post', async () => {
    const adapter = makeInstagramAdapter(ENV, { sleep: NO_SLEEP });
    const r = recorded({ platform: 'instagram', note: 'no calls expected', calls: [] });
    const result = await adapter.post({ text: 'caption only' }, r.fetcher);
    expect(result.ok).toBe(false);
    expect(result.error ?? '').toContain('requires an image');
    expect(r.calls.length).toBe(0);
  });

  it('credentials are not permission: without the opt-in the adapter is not enabled', () => {
    expect(makeInstagramAdapter({ IG_USER_ID: 'ig-1', IG_ACCESS_TOKEN: 'igtoken' }).enabled()).toBe(false);
    expect(makeInstagramAdapter(ENV).enabled()).toBe(true);
  });
});
