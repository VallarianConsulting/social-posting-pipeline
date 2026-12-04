import { logger } from '../../utils/logger';
import { readBody, type PostResult, type SocialPostInput } from './types';

/** Graph API v26.0 released 2026-07-29 (developers.facebook.com/docs/graph-api/changelog/versions). */
export const FB_GRAPH_VERSION = 'v26.0';

export interface FacebookCreds {
  pageId: string;
  accessToken: string;
}

export function facebookCredsFromEnv(env: NodeJS.ProcessEnv = process.env): FacebookCreds | null {
  const pageId = (env.FB_PAGE_ID || '').trim();
  const accessToken = (env.FB_ACCESS_TOKEN || '').trim();
  return pageId && accessToken ? { pageId, accessToken } : null;
}

export async function postToFacebook(creds: FacebookCreds, input: SocialPostInput): Promise<PostResult> {
  try {
    const endpoint = input.imageUrl ? 'photos' : 'feed';
    const body: Record<string, string> = { access_token: creds.accessToken };
    if (input.imageUrl) {
      body.url = input.imageUrl;
      body.caption = input.text;
    } else {
      body.message = input.text;
    }
    const res = await fetch(`https://graph.facebook.com/${FB_GRAPH_VERSION}/${creds.pageId}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await readBody(res);
      logger.error('Facebook API error', { status: res.status, body: text });
      return { ok: false, error: `Facebook ${res.status}: ${text}` };
    }
    const data = (await res.json()) as { id?: string; post_id?: string };
    const id = data.post_id || data.id;
    return id ? { ok: true, id } : { ok: false, error: 'Facebook response had no id' };
  } catch (error) {
    logger.error('Facebook post failed', { error });
    return { ok: false, error: `Facebook exception: ${(error as Error).message}` };
  }
}
