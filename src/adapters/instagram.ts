/**
 * Instagram adapter (Graph API): container, bounded wait for the container, publish.
 *
 * Two rules that are easy to get wrong:
 * - Instagram has no text-only feed post, so no image means no post, not a text-only fallback.
 * - Credentials alone are not permission. Direct posting runs only with an explicit opt-in, because a
 *   second route that posts the same account posts everything twice. The opt-in is checked before the
 *   credentials, so a no-creds state and an opted-out state are different answers.
 * The caption limit used here is marked unverified in text.ts: Meta's own doc does not state one.
 */
import { call, fail, json, defaultSleep } from '../http.ts';
import { FB_GRAPH_VERSION, graphCredsFromEnv, readGraphObject, type GraphCreds } from './facebook.ts';
import type { Fetcher, PostInput, PostResult, Publisher } from '../types.ts';

export const MAX_POLLS = 12;
export const POLL_INTERVAL_MS = 5000;

export function instagramDirectPostEnabled(env: NodeJS.ProcessEnv): boolean {
  return (env.IG_DIRECT_POST_ENABLED || '').trim().toLowerCase() === 'true';
}

export function makeInstagramAdapter(env: NodeJS.ProcessEnv, opts: { sleep?: (ms: number) => Promise<void>; maxPolls?: number; pollIntervalMs?: number } = {}): Publisher {
  const optedIn = instagramDirectPostEnabled(env);
  const creds = graphCredsFromEnv(env, 'IG_USER_ID', 'IG_ACCESS_TOKEN');
  const sleep = opts.sleep ?? defaultSleep;
  const interval = opts.pollIntervalMs ?? POLL_INTERVAL_MS;
  const maxPolls = opts.maxPolls ?? MAX_POLLS;

  return {
    name: 'instagram',
    // No opt-in means no post, whatever the credentials say.
    enabled: () => optedIn && creds !== null,
    post: async (input, fetcher) => {
      const c = creds as GraphCreds;
      if (!input.imageUrl) return { ok: false, error: 'Instagram requires an image; none provided' };
      const create = await call({ fetcher }, `https://graph.facebook.com/${FB_GRAPH_VERSION}/${c.userId}/media`, {
        method: 'POST',
        body: new URLSearchParams({ image_url: input.imageUrl, caption: input.text, access_token: c.accessToken }),
      });
      if (!create.ok) return { ok: false, error: await fail('container', 'Instagram', create) };
      const containerId = ((await json(create)) as { id?: string }).id;
      if (!containerId) return { ok: false, error: 'Instagram container response had no id' };

      let status = '';
      for (let polls = 0; polls < maxPolls; polls++) {
        const st = await call({ fetcher }, `https://graph.facebook.com/${FB_GRAPH_VERSION}/${containerId}?fields=status_code&access_token=${encodeURIComponent(c.accessToken)}`);
        if (!st.ok) return { ok: false, error: await fail('status', 'Instagram', st) };
        status = ((await json(st)) as { status_code?: string }).status_code || '';
        if (status === 'FINISHED') break;
        if (status === 'ERROR' || status === 'EXPIRED') return { ok: false, error: `Instagram container ${status}` };
        await sleep(interval);
      }
      if (status !== 'FINISHED') return { ok: false, error: `Instagram container not ready after ${maxPolls} polls (status=${status || 'unknown'})` };

      const pub = await call({ fetcher }, `https://graph.facebook.com/${FB_GRAPH_VERSION}/${c.userId}/media_publish`, {
        method: 'POST',
        body: new URLSearchParams({ creation_id: containerId, access_token: c.accessToken }),
      });
      if (!pub.ok) return { ok: false, error: await fail('publish', 'Instagram', pub) };
      const id = ((await json(pub)) as { id?: string }).id;
      return id ? { ok: true, id, imageSkipped: false } : { ok: false, error: 'Instagram publish response had no id' };
    },
    readBack: async (id, fetcher) => readGraphObject(creds as GraphCreds, id, fetcher, 'Instagram'),
  };
}
