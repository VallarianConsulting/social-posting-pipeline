import { describe, it, expect } from 'vitest';
import { runOnce } from '../src/pipeline.ts';
import { MemoryStore, type Store, type ClaimKey } from '../src/store.ts';
import { makeStub, type StubState } from './helpers/stub.ts';
import library from '../fixtures/library.json';
import type { LibraryPost } from '../src/types.ts';

const posts = library.posts as LibraryPost[];
const ENV = { SOCIAL_POSTING_ENABLED: 'true' };
const NOW = new Date('2026-12-04T14:00:00Z');
const NO_FETCH = async () => { throw new Error('no network in tests'); };

/** A store whose record write fails — the shape of the failure the double-post guard exists for. */
function recordFails(base: MemoryStore): Store {
  return {
    claim: (k: ClaimKey, owner: string) => base.claim(k, owner),
    settle: (k: ClaimKey, owner: string, s) => base.settle(k, owner, s),
    log: async () => { throw new Error('record write failed'); },
    readLog: () => base.readLog(),
    readClaim: (k: ClaimKey) => base.readClaim(k),
  };
}

async function run(store: Store, state: StubState, runId: string) {
  return runOnce({ posts, store, adapters: [makeStub('x', state)], env: ENV, now: NOW, runId, fetcher: NO_FETCH });
}

describe('the same post is posted once', () => {
  it('RED: a post that went out but was never recorded must not be posted again', async () => {
    const base = new MemoryStore();
    const store = recordFails(base);
    const state: StubState = { posts: 0, attempts: 0, confirm: true };

    const first = await run(store, state, 'run-1');
    expect(first.results.x.status).toBe('posted'); // the post is live, the record is not

    const second = await run(store, state, 'run-2');
    // Before the pre-claim: the second run reads the log, sees nothing, and posts again. This is the gap.
    expect(['already_posted', 'in_flight']).toContain(second.results.x.status);
    expect(state.posts).toBe(1);
  });

  it('RED: two runs in flight at the same time — the second one cannot post', async () => {
    const store = new MemoryStore();
    const state: StubState = { posts: 0, attempts: 0, confirm: true };

    // Run A holds the slot for today's post and has not finished. Run B looks before A settles it.
    await store.claim({ day: '2026-12-04', platform: 'x', contentId: 'p-4' }, 'run-a');
    const b = await run(store, state, 'run-b');
    expect(b.results.x.status).toBe('in_flight');
    expect(state.posts).toBe(0);
  });

  it('CONTROL: a post that failed created nothing, so a retry is allowed to post', async () => {
    const store = new MemoryStore();
    const state: StubState = { posts: 0, attempts: 0, confirm: true, failFirstPost: true };

    const first = await run(store, state, 'run-1');
    expect(first.results.x.status).toBe('failed');

    const second = await run(store, state, 'run-2');
    expect(second.results.x.status).toBe('posted');
    expect(state.posts).toBe(1);
  });

  it('CONTROL: the normal path — a recorded post is not posted twice', async () => {
    const store = new MemoryStore();
    const state: StubState = { posts: 0, attempts: 0, confirm: true };

    const first = await run(store, state, 'run-1');
    expect(first.results.x.status).toBe('posted');

    const second = await run(store, state, 'run-2');
    expect(['already_posted', 'in_flight']).toContain(second.results.x.status);
    expect(state.posts).toBe(1);
  });
});
