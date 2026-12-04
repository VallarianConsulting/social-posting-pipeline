import { describe, it, expect } from 'vitest';
import { makeXAdapter, uploadVideo, mp4DurationSeconds, MAX_IMAGE_BYTES } from '../../src/adapters/x.ts';
import { loadFixture, recorded, sameCalls, fakeMp4 } from '../helpers/fixture.ts';

const ENV = { X_API_KEY: 'k', X_API_SECRET: 's', X_ACCESS_TOKEN: 't', X_ACCESS_SECRET: 'a' };
const NO_SLEEP = async (_ms: number) => {};

describe('X adapter', () => {
  it('posts an image: upload, tweet, then reads the tweet back', async () => {
    const f = loadFixture('x-image');
    const r = recorded(f);
    const adapter = makeXAdapter(ENV);
    const result = await adapter.post(
      { text: 'hello', imageUrl: 'https://example.test/image/p-1.png', loadImage: async () => ({ bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' }) },
      r.fetcher,
    );
    expect(result.ok).toBe(true);
    expect(result.id).toBe('t-1');
    const back = await adapter.readBack(result.id as string, r.fetcher);
    expect(back.confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('posts native video through the chunked protocol (one segment for a fixture-sized file)', async () => {
    const f = loadFixture('x-video');
    const r = recorded(f, { bytes: fakeMp4(1) });
    const adapter = makeXAdapter(ENV, { sleep: NO_SLEEP });
    const result = await adapter.post({ text: 'hello', videoUrl: 'https://example.test/video/p-3.mp4' }, r.fetcher);
    expect(result.ok).toBe(true);
    expect(result.videoSkipped).toBe(false);
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('a 4xx on a video tweet means nothing was created, so it retries once with the image and says so', async () => {
    const f = loadFixture('x-video-rejected');
    const r = recorded(f, { bytes: fakeMp4(1) });
    const adapter = makeXAdapter(ENV, { sleep: NO_SLEEP });
    const result = await adapter.post(
      { text: 'hello', videoUrl: 'https://example.test/video/p-3.mp4', loadImage: async () => ({ bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' }) },
      r.fetcher,
    );
    expect(result.ok).toBe(true);
    expect(result.videoSkipped).toBe(true);
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('reads the duration from a version-1 mvhd box as well, and returns null for a truncated box', () => {
    // size, 'mvhd', version 1 + flags, creation(8), modification(8), timescale, duration(8)
    const bytes = new Uint8Array(4 + 4 + 4 + 8 + 8 + 4 + 8);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(0, bytes.byteLength);
    bytes.set([0x6d, 0x76, 0x68, 0x64], 4);
    bytes[8] = 1;
    dv.setUint32(28, 1000);            // timescale
    dv.setBigUint64(32, 21n * 60n * 1000n); // 21 minutes
    expect(mp4DurationSeconds(bytes)).toBe(1260);
    expect(mp4DurationSeconds(new Uint8Array(12))).toBe(null); // a box that is cut off is not guessed
  });

  it('reads the duration from the mp4 box and refuses a video over the account cap before it uploads anything', async () => {
    const big = fakeMp4(21 * 60); // one minute over the 20-minute default-account cap
    const f = loadFixture("x-video-too-long");
    const r = recorded(f, { bytes: big });
    await expect(uploadVideo({ apiKey: 'k', apiSecret: 's', accessToken: 't', accessSecret: 'a' }, 'https://example.test/video.mp4', r.fetcher, { sleep: NO_SLEEP }))
      .rejects.toThrow('over the 1200s cap');
    expect(sameCalls(r.calls, f)).toBe(true); // only the download happened, then the refusal
  });

  it('an image over the 5 MB cap posts text only, and the run records imageSkipped rather than dropping it quietly', async () => {
    const f = loadFixture('x-text-only');
    const r = recorded(f);
    const adapter = makeXAdapter(ENV);
    const result = await adapter.post(
      { text: 'hello', loadImage: async () => ({ bytes: new Uint8Array(MAX_IMAGE_BYTES + 1), contentType: 'image/png' }) },
      r.fetcher,
    );
    expect(result.ok).toBe(true);
    expect(result.imageSkipped).toBe(true);
    expect((await adapter.readBack(result.id as string, r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('refuses to post when any part of the credentials is missing', () => {
    expect(makeXAdapter({ X_API_KEY: 'k', X_API_SECRET: 's', X_ACCESS_TOKEN: 't' }).enabled()).toBe(false);
  });
});
