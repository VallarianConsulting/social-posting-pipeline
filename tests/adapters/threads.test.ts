import { describe, it, expect } from 'vitest';
import { makeThreadsAdapter } from '../../src/adapters/threads.ts';
import { loadFixture, recorded, sameCalls } from '../helpers/fixture.ts';

const ENV = { THREADS_USER_ID: 'th-1', THREADS_ACCESS_TOKEN: 'thtoken' };
const NO_SLEEP = async (_ms: number) => {};

describe('Threads adapter', () => {
  it('container, bounded wait for FINISHED, publish, then read back', async () => {
    const f = loadFixture('threads');
    const r = recorded(f);
    const adapter = makeThreadsAdapter(ENV, { sleep: NO_SLEEP });
    const result = await adapter.post({ text: 'hello', imageUrl: 'https://example.test/image/p-1.png' }, r.fetcher);
    expect(result.ok).toBe(true);
    expect(result.id).toBe('th-1');
    expect((await adapter.readBack('th-1', r.fetcher)).confirmed).toBe(true);
    expect(sameCalls(r.calls, f)).toBe(true);
  });

  it('the wait is bounded and says so — it does not poll forever', async () => {
    const f = loadFixture('threads-timeout');
    const r = recorded(f);
    const adapter = makeThreadsAdapter(ENV, { sleep: NO_SLEEP, maxPolls: 3 });
    const result = await adapter.post({ text: 'hello', imageUrl: 'https://example.test/image/p-1.png' }, r.fetcher);
    expect(result.ok).toBe(false);
    expect(result.error ?? '').toContain('not ready after 3 polls');
    expect(sameCalls(r.calls, f)).toBe(true); // exactly the bounded number of polls, no more
  });
});
