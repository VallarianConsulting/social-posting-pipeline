/**
 * Facebook adapter (Graph API). One call: `photos` when there is an image to fetch, `feed` when there is
 * text only. Read-back reads the object back by id.
 *
 * Graph v26.0 is the current version. The version is named here rather than read from a config default
 * so that a change to it is a change someone can see.
 */
import { call, fail, json } from '../http.ts';
import type { Fetcher, PostInput, PostResult, Publisher } from '../types.ts';

export const FB_GRAPH_VERSION = 'v26.0';

export interface GraphCreds {
  userId: string;
  accessToken: string;
}

export function graphCredsFromEnv(env: NodeJS.ProcessEnv, idName: string, tokenName: string): GraphCreds | null {
  const userId = (env[idName] || '').trim();
  const accessToken = (env[tokenName] || '').trim();
  return userId && accessToken ? { userId, accessToken } : null;
}

export function makeFacebookAdapter(env: NodeJS.ProcessEnv): Publisher {
  const creds = graphCredsFromEnv(env, 'FB_PAGE_ID', 'FB_ACCESS_TOKEN');
  return {
    name: 'facebook',
    enabled: () => creds !== null,
    post: async (input, fetcher) => {
      const c = creds as GraphCreds;
      const endpoint = input.imageUrl ? 'photos' : 'feed';
      const body: Record<string, string> = { access_token: c.accessToken };
      if (input.imageUrl) {
        body.url = input.imageUrl;
        body.caption = input.text;
      } else {
        body.message = input.text;
      }
      const res = await call({ fetcher }, `https://graph.facebook.com/${FB_GRAPH_VERSION}/${c.userId}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) return { ok: false, error: await fail(endpoint, 'Facebook', res) };
      const data = (await json(res)) as { id?: string; post_id?: string };
      const id = data.post_id || data.id;
      return id ? { ok: true, id } : { ok: false, error: 'Facebook response had no id' };
    },
    readBack: async (id, fetcher) => readGraphObject(creds as GraphCreds, id, fetcher, 'Facebook'),
  };
}

/** Graph objects are read back by id. A read that does not return the same id is not a confirmation. */
export async function readGraphObject(creds: GraphCreds, id: string, fetcher: Fetcher, platform: string): Promise<{ confirmed: boolean; error?: string }> {
  const res = await call({ fetcher }, `https://graph.facebook.com/${FB_GRAPH_VERSION}/${id}?access_token=${encodeURIComponent(creds.accessToken)}`);
  if (!res.ok) return { confirmed: false, error: await fail('read-back', platform, res) };
  const data = (await json(res)) as { id?: string };
  return data.id === id ? { confirmed: true } : { confirmed: false, error: 'read-back returned a different id' };
}
