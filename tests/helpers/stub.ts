/**
 * The test double that stands in for a platform: it counts what it was asked to post and confirms it.
 *
 * The double-post test needs to know how many posts actually happened, so the counter is the assertion.
 * `readBack` is part of the interface even for a stub: a run must ask, and a stub that always confirms
 * keeps the test about the claim rather than about the read.
 */
import type { Fetcher, PostInput, PostResult, Publisher, ResponseLike } from '../../src/types.ts';

export interface StubState {
  name?: string;
  /** Posts that actually happened. A failed attempt is not a post. */
  posts: number;
  attempts: number;
  confirm: boolean;
  failFirstPost?: boolean;
}

export function makeStub(name: string, state: StubState): Publisher {
  return {
    name,
    enabled: () => true,
    post: async (input: PostInput, _fetcher: Fetcher): Promise<PostResult> => {
      state.attempts += 1;
      if (state.failFirstPost && state.attempts === 1) {
        return { ok: false, error: `${name} fixture: refused (429)` };
      }
      state.posts += 1;
      return { ok: true, id: `${name}-${state.posts}` };
    },
    readBack: async (id: string, _fetcher: Fetcher): Promise<{ confirmed: boolean; error?: string }> => (state.confirm ? { confirmed: true } : { confirmed: false, error: `${name} fixture: read-back returned nothing` }),
  };
}

/** A response double shaped like the smallest contract the pipeline reads. */
export function res(status: number, body: unknown): ResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

/** A fetcher that answers from a recorded fixture: a list of (url pattern, response) pairs. */
export function fixtureFetcher(fixture: Array<{ url: string; status: number; body: unknown }>): Fetcher {
  return async (url) => {
    const hit = fixture.find((f) => url.startsWith(f.url));
    if (!hit) throw new Error(`fixture has no response for ${url}`);
    return res(hit.status, hit.body);
  };
}
