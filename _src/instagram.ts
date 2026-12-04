// Instagram adapter: container -> wait until FINISHED -> media_publish.
// Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing
import { logger } from '../../utils/logger';
import { readBody, type PostResult, type SocialPostInput } from './types';
import { FB_GRAPH_VERSION } from './facebook';

const GRAPH = `https://graph.facebook.com/${FB_GRAPH_VERSION}`;

export interface InstagramCreds {
  userId: string;
  accessToken: string;
}

export interface InstagramOptions {
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
}

/**
 * Sofia's Instagram posts through Buffer, so a direct post here would be a duplicate.
 * Direct posting runs only with IG_DIRECT_POST_ENABLED=true; credentials alone never post.
 */
export function instagramDirectPostEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.IG_DIRECT_POST_ENABLED || '').trim().toLowerCase() === 'true';
}

/** Empty or partial env, or no explicit opt-in, means no creds, so nothing is ever sent. */
export function instagramCredsFromEnv(env: NodeJS.ProcessEnv = process.env): InstagramCreds | null {
  if (!instagramDirectPostEnabled(env)) return null;
  const userId = (env.IG_USER_ID || '').trim();
  const accessToken = (env.IG_ACCESS_TOKEN || '').trim();
  return userId && accessToken ? { userId, accessToken } : null;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function fail(what: string, res: Response): Promise<PostResult> {
  const body = await readBody(res);
  logger.error(`Instagram ${what} error`, { status: res.status, body });
  return { ok: false, error: `Instagram ${what} ${res.status}: ${body}` };
}

export async function postToInstagram(
  creds: InstagramCreds,
  input: SocialPostInput,
  opts: InstagramOptions = {},
): Promise<PostResult> {
  // Instagram has no text-only feed post: an image is required.
  if (!input.imageUrl) return { ok: false, error: 'Instagram requires an image; none provided' };
  const sleep = opts.sleep ?? defaultSleep;
  const interval = opts.pollIntervalMs ?? 5000;
  const maxPolls = opts.maxPolls ?? 12;
  try {
    const create = await fetch(`${GRAPH}/${creds.userId}/media`, {
      method: 'POST',
      body: new URLSearchParams({ image_url: input.imageUrl, caption: input.text, access_token: creds.accessToken }),
    });
    if (!create.ok) return fail('container', create);
    const { id: containerId } = (await create.json()) as { id?: string };
    if (!containerId) return { ok: false, error: 'Instagram container response had no id' };

    let status = '';
    for (let i = 0; i < maxPolls; i++) {
      const st = await fetch(
        `${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(creds.accessToken)}`,
      );
      if (!st.ok) return fail('status', st);
      const body = (await st.json()) as { status_code?: string };
      status = body.status_code || '';
      if (status === 'FINISHED') break;
      if (status === 'ERROR' || status === 'EXPIRED') {
        logger.error('Instagram container failed', { status });
        return { ok: false, error: `Instagram container ${status}` };
      }
      await sleep(interval);
    }
    if (status !== 'FINISHED') return { ok: false, error: `Instagram container not ready after wait (status=${status})` };

    const pub = await fetch(`${GRAPH}/${creds.userId}/media_publish`, {
      method: 'POST',
      body: new URLSearchParams({ creation_id: containerId, access_token: creds.accessToken }),
    });
    if (!pub.ok) return fail('publish', pub);
    const { id } = (await pub.json()) as { id?: string };
    return id ? { ok: true, id } : { ok: false, error: 'Instagram publish response had no id' };
  } catch (error) {
    logger.error('Instagram post failed', { error });
    return { ok: false, error: `Instagram exception: ${(error as Error).message}` };
  }
}
