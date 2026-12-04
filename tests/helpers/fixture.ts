/**
 * Recorded fixtures: a list of calls in the order the adapter should make them, with the response the
 * platform gave. A test asserts the calls the adapter actually made — that is what proves it followed the
 * protocol, not just that it returned something.
 *
 * Everything in these fixtures is synthetic: made-up ids, no real account, no real post.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Fetcher, ResponseLike } from '../../src/types.ts';

export interface FixtureCall {
  url: string;
  method?: string;
  status: number;
  body: unknown;
}

export interface Fixture {
  platform: string;
  note: string;
  calls: FixtureCall[];
}

export function loadFixture(name: string): Fixture {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../fixtures/adapters/${name}.json`, import.meta.url)), 'utf8')) as Fixture;
}

export interface Recorded {
  fetcher: Fetcher;
  calls: Array<{ url: string; method: string }>;
}

/** A fetcher that answers from the fixture and records what was called, in order. */
export function recorded(f: Fixture, opts: { bytes?: Uint8Array } = {}): Recorded {
  const calls: Recorded['calls'] = [];
  let i = 0;
  const fetcher: Fetcher = async (url, init) => {
    const expected = f.calls[i++];
    if (!expected) throw new Error(`fixture ${f.platform}: unexpected call ${url}`);
    calls.push({ url, method: (init?.method ?? 'GET').toUpperCase() });
    const res: ResponseLike = {
      ok: expected.status >= 200 && expected.status < 300,
      status: expected.status,
      json: async () => expected.body,
      text: async () => typeof expected.body === 'string' ? expected.body : JSON.stringify(expected.body),
      headers: { get: (n: string) => (n === 'content-type' ? 'video/mp4' : null) },
      ...(opts.bytes ? { arrayBuffer: async () => opts.bytes as unknown as ArrayBuffer } : {}),
    };
    return res;
  };
  return { fetcher, calls };
}

/** Assert the calls the adapter made are the fixture's calls. */
export function sameCalls(calls: Recorded['calls'], fixture: Fixture): boolean {
  if (calls.length !== fixture.calls.length) return false;
  return calls.every((c, i) => c.url === fixture.calls[i].url && c.method === (fixture.calls[i].method ?? 'GET').toUpperCase());
}

/** A minimal mp4 whose `mvhd` box carries a duration, so the duration check can be tested without a file. */
export function fakeMp4(seconds: number, timescale = 1000): Uint8Array {
  // size, 'mvhd', version+flags, creation, modification, timescale, duration
  const bytes = new Uint8Array(4 + 4 + 4 + 4 + 4 + 4 + 4);
  let o = 0;
  const put = (n: number) => { bytes[o++] = n & 0xff; };
  const u32 = (n: number) => { for (let k = 3; k >= 0; k--) put((n >>> (8 * k)) & 0xff); };
  u32(32);
  bytes.set([0x6d, 0x76, 0x68, 0x64], o); o += 4;
  put(0); put(0); put(0); put(0); // version 0 + three flag bytes
  u32(0); // creation
  u32(0); // modification
  u32(timescale);
  u32(seconds * timescale);
  return bytes;
}
