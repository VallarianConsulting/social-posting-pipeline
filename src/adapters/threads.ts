/**
 * Threads adapter (Graph API): create a container, wait for it with a bounded poll, then publish.
 *
 * Threads has no text-only post without a container, and a container is not publishable until it reports
 * FINISHED. The wait is bounded on purpose: a poll loop with no bound is a request loop that can hang a
 * serverless run.
 */
import { call, fail, json, defaultSleep } from '../http.ts';
import { FB_GRAPH_VERSION, graphCredsFromEnv, readGraphObject, type GraphCreds } from './facebook.ts';
import type { Fetcher, PostInput, PostResult, Publisher } from '../types.ts';

export const MAX_POLLS = 10;
export const POLL_INTERVAL_MS = 2000;

export function makeThreadsAdapter(env: NodeJS.ProcessEnv, opts: { sleep?: (ms: number) => Promise<void>; maxPolls?: number; pollIntervalMs?: number } = {}): Publisher {
  const creds = graphCredsFromEnv(env, 'THREADS_USER_ID', 'THREADS_ACCESS_TOKEN');
  const sleep = opts.sleep ?? defaultSleep;
  const interval = opts.pollIntervalMs ?? POLL_INTERVAL_MS;
  const maxPolls = opts.maxPolls ?? MAX_POLLS;

  return {
    name: 'threads',
    enabled: () => creds !== null,
    post: async (input, fetcher) => {
      const c = creds as GraphCreds;
      const params = new URLSearchParams({ text: input.text, access_token: c.accessToken });
      params.set('media_type', input.imageUrl ? 'IMAGE' : 'TEXT');
      if (input.imageUrl) params.set('image_url', input.imageUrl);

      const create = await call({ fetcher }, `https://graph.threads.net/${FB_GRAPH_VERSION}/${c.userId}/threads`, { method: 'POST', body: params });
      if (!create.ok) return { ok: false, error: await fail('container', 'Threads', create) };
      const containerId = ((await json(create)) as { id?: string }).id;
      if (!containerId) return { ok: false, error: 'Threads container response had no id' };

      let status = '';
      for (let polls = 0; polls < maxPolls; polls++) {
        const st = await call({ fetcher }, `https://graph.threads.net/${FB_GRAPH_VERSION}/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(c.accessToken)}`);
        if (!st.ok) return { ok: false, error: await fail('status', 'Threads', st) };
        const body = (await json(st)) as { status?: string; error_message?: string };
        status = body.status || '';
        if (status === 'FINISHED') break;
        if (status === 'ERROR' || status === 'EXPIRED') {
          return { ok: false, error: `Threads container ${status}: ${body.error_message ?? ''}` };
        }
        await sleep(interval);
      }
      if (status !== 'FINISHED') return { ok: false, error: `Threads container not ready after ${maxPolls} polls (status=${status || 'unknown'})` };

      const pub = await call({ fetcher }, `https://graph.threads.net/${FB_GRAPH_VERSION}/${c.userId}/threads_publish`, {
        method: 'POST',
        body: new URLSearchParams({ creation_id: containerId, access_token: c.accessToken }),
      });
      if (!pub.ok) return { ok: false, error: await fail('publish', 'Threads', pub) };
      const id = ((await json(pub)) as { id?: string }).id;
      return id ? { ok: true, id } : { ok: false, error: 'Threads publish response had no id' };
    },
    readBack: async (id, fetcher) => {
      const c = creds as GraphCreds;
      const res = await call({ fetcher }, `https://graph.threads.net/${FB_GRAPH_VERSION}/${id}?access_token=${encodeURIComponent(c.accessToken)}`);
      if (!res.ok) return { confirmed: false, error: await fail('read-back', 'Threads', res) };
      const data = (await json(res)) as { id?: string };
      return data.id === id ? { confirmed: true } : { confirmed: false, error: 'read-back returned a different id' };
    },
  };
}
