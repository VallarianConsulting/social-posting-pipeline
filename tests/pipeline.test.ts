import { describe, it, expect } from 'vitest';
import { runOnce } from '../src/pipeline.ts';
import { MemoryStore } from '../src/store.ts';
import { makeStub, type StubState } from './helpers/stub.ts';
import library from '../fixtures/library.json';
import type { LibraryPost } from '../src/types.ts';

const posts = library.posts as LibraryPost[];
const ON = { SOCIAL_POSTING_ENABLED: 'true' };
const NOW = new Date('2026-12-04T14:00:00Z');
const NO_FETCH = async () => { throw new Error('no network in tests'); };

async function run(store: MemoryStore, adapters: StubState[], env: NodeJS.ProcessEnv, runId = 'r1', now = NOW) {
  const publishers = adapters.map((s) => makeStub(s.name ?? "x", s));
  return runOnce({ posts, store, adapters: publishers, env, now, runId, fetcher: NO_FETCH });
}

describe('what a run does and does not do', () => {
  it('off means off: an off day reads nothing and writes nothing', async () => {
    const store = new MemoryStore();
    const state = { name: 'x', posts: 0, attempts: 0, confirm: true };
    const r = await run(store, [state], {});
    expect(r.skipped).toBe('posting_disabled');
    expect(await store.readLog()).toHaveLength(0);
    expect(state.attempts).toBe(0);
  });

  it('nothing approved: skipped, and the day counter does not move because nothing was written', async () => {
    const store = new MemoryStore();
    const onlyUnapproved = [{ ...posts[1] }];
    const state = { name: 'x', posts: 0, attempts: 0, confirm: true };
    const r = await runOnce({ posts: onlyUnapproved, store, adapters: [makeStub('x', state)], env: ON, now: NOW, runId: 'r1', fetcher: NO_FETCH });
    expect(r.skipped).toBe('no_approved_post');
    expect(await store.readLog()).toHaveLength(0);
    expect(state.attempts).toBe(0);
  });

  it('a post that needs an image is never posted with an invented one', async () => {
    const store = new MemoryStore();
    const noMedia = [{ ...posts[0], media: null }];
    const state = { name: 'x', posts: 0, attempts: 0, confirm: true };
    const r = await runOnce({ posts: noMedia, store, adapters: [makeStub('x', state)], env: ON, now: NOW, runId: 'r1', fetcher: NO_FETCH });
    expect(r.skipped).toBe('no_media');
    expect(state.attempts).toBe(0);
  });

  it('a post restricted to one platform runs only that platform, and the others are named as not enabled', async () => {
    const store = new MemoryStore();
    const xOnly = { name: 'x', posts: 0, attempts: 0, confirm: true };
    const bsky = { name: 'bluesky', posts: 0, attempts: 0, confirm: true };
    // One prior posted day puts the counter at 2, which is p-3 — the post restricted to x.
    await store.log({ day: '2026-12-05', platform: 'x', content_id: 'p-1', status: 'posted', external_id: null, confirmed: true, run_id: 'r0' });
    const r = await run(store, [xOnly, bsky], ON, 'r1', new Date('2026-12-06T14:00:00Z'));
    expect(r.post_id).toBe('p-3');
    expect(Object.keys(r.results)).toEqual(['x']);
    expect(xOnly.attempts).toBe(1);
    expect(bsky.attempts).toBe(0);
  });

  it('read-back is its own answer: an unconfirmed post is reported as unconfirmed, not as live', async () => {
    const store = new MemoryStore();
    const state = { name: 'x', posts: 0, attempts: 0, confirm: false };
    const r = await run(store, [state], ON);
    expect(r.results.x.status).toBe('unconfirmed');
    expect(r.results.x.confirmed).toBe(false);
    const rows = await store.readLog();
    expect(rows[0].confirmed).toBe(false);
    expect(rows[0].status).toBe('posted'); // the post went out; the confirmation is a separate fact
  });

  it('a failed post releases its slot, so the next run can post', async () => {
    const store = new MemoryStore();
    const state = { name: 'x', posts: 0, attempts: 0, confirm: true, failFirstPost: true };
    const first = await run(store, [state], ON, 'r1');
    expect(first.results.x.status).toBe('failed');
    const second = await run(store, [state], ON, 'r2');
    expect(second.results.x.status).toBe('posted');
    expect(state.posts).toBe(1);
  });
});
