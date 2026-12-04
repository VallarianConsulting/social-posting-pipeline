import { describe, it, expect } from 'vitest';
import { makeBlueskyAdapter, buildLinkFacets, BSKY_MAX_BLOB_BYTES } from '../../src/adapters/bluesky.ts';
import { loadFixture, recorded, sameCalls } from '../helpers/fixture.ts';

const ENV = { BSKY_HANDLE: 'synthetic.test', BSKY_APP_PASSWORD: 'password' };

describe('Bluesky adapter', () => {
  it('session, blob, createRecord, then the record read back', async () => {
    const f = loadFixture('bluesky');
    const r = recorded(f);
    const adapter = makeBlueskyAdapter(ENV);
    const result = await adapter.post(
      { text: 'hello https://example.test/word', altText: 'a synthetic card', imageUrl: 'https://example.test/image/p-1.png', loadImage: async () => ({ bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' }) },
      r.fetcher,
    );
    expect(result.ok).toBe(true);
    expect(result.id).toBe('at://did:plc:abc123/app.bsky.feed.post/rkey1');
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('facet indexes are UTF-8 byte offsets, not string positions', () => {
    const text = '¡hola! https://example.test/word'; // 6 bytes before the URL, 6 characters before it only if they matched
    const facets = buildLinkFacets(text);
    expect(facets.length).toBe(1);
    expect(facets[0].index.byteStart).toBe(Buffer.byteLength('¡hola! ', 'utf8'));
    expect(facets[0].index.byteEnd).toBe(facets[0].index.byteStart + Buffer.byteLength('https://example.test/word', 'utf8'));
  });

  it('over the blob cap: no upload call, text record only, and the run says imageSkipped', async () => {
    const f = loadFixture('bluesky-no-image');
    const r = recorded(f);
    const adapter = makeBlueskyAdapter(ENV);
    const result = await adapter.post(
      { text: 'hello', loadImage: async () => ({ bytes: new Uint8Array(BSKY_MAX_BLOB_BYTES + 1), contentType: 'image/png' }) },
      r.fetcher,
    );
    expect(result.ok).toBe(true);
    expect(result.imageSkipped).toBe(true);
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });
});
