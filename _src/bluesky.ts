// Bluesky adapter (AT Protocol, no SDK): createSession -> uploadBlob -> createRecord.
import { logger } from '../../utils/logger';
import { readBody, type PostResult, type SocialPostInput } from './types';

const PDS = 'https://bsky.social';
/** Bluesky's image blob cap is 1,000,000 bytes. */
export const BSKY_MAX_BLOB_BYTES = 1_000_000;

export interface BlueskyCreds {
  handle: string;
  appPassword: string;
}

export function blueskyCredsFromEnv(env: NodeJS.ProcessEnv = process.env): BlueskyCreds | null {
  const handle = (env.BSKY_HANDLE || '').trim();
  const appPassword = (env.BSKY_APP_PASSWORD || '').trim();
  return handle && appPassword ? { handle, appPassword } : null;
}

export interface LinkFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: 'app.bsky.richtext.facet#link'; uri: string }>;
}

/** Clickable-link facets. Offsets are UTF-8 byte offsets, as the protocol requires. */
export function buildLinkFacets(text: string): LinkFacet[] {
  const facets: LinkFacet[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    const byteStart = Buffer.byteLength(text.slice(0, m.index), 'utf8');
    facets.push({
      index: { byteStart, byteEnd: byteStart + Buffer.byteLength(url, 'utf8') },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }],
    });
  }
  return facets;
}

async function fail(what: string, res: Response): Promise<PostResult> {
  const body = await readBody(res);
  logger.error(`Bluesky ${what} error`, { status: res.status, body });
  return { ok: false, error: `Bluesky ${what} ${res.status}: ${body}` };
}

export async function postToBluesky(creds: BlueskyCreds, input: SocialPostInput): Promise<PostResult> {
  try {
    const sessionRes = await fetch(`${PDS}/xrpc/com.atproto.server.createSession`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: creds.handle, password: creds.appPassword }),
    });
    if (!sessionRes.ok) return fail('createSession', sessionRes);
    const session = (await sessionRes.json()) as { accessJwt: string; did: string };
    const auth = { Authorization: `Bearer ${session.accessJwt}` };

    let embed: Record<string, unknown> | undefined;
    let imageSkipped = false;
    const img = input.loadImage ? await input.loadImage() : null;
    if (input.loadImage && !img) imageSkipped = true;
    if (img) {
      if (img.bytes.byteLength > BSKY_MAX_BLOB_BYTES) {
        logger.warn('Bluesky image over 1MB, posting text only', { bytes: img.bytes.byteLength });
        imageSkipped = true;
      } else {
        const up = await fetch(`${PDS}/xrpc/com.atproto.repo.uploadBlob`, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': img.contentType },
          body: Buffer.from(img.bytes),
        });
        if (!up.ok) return fail('uploadBlob', up);
        const { blob } = (await up.json()) as { blob: unknown };
        embed = {
          $type: 'app.bsky.embed.images',
          images: [{ alt: input.altText || '', image: blob }],
        };
      }
    }

    const facets = buildLinkFacets(input.text);
    const record: Record<string, unknown> = {
      $type: 'app.bsky.feed.post',
      text: input.text,
      createdAt: new Date().toISOString(),
      langs: ['en', 'es'],
    };
    if (facets.length) record.facets = facets;
    if (embed) record.embed = embed;

    const create = await fetch(`${PDS}/xrpc/com.atproto.repo.createRecord`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: session.did, collection: 'app.bsky.feed.post', record }),
    });
    if (!create.ok) return fail('createRecord', create);
    const data = (await create.json()) as { uri?: string };
    return data.uri ? { ok: true, id: data.uri, imageSkipped } : { ok: false, error: 'Bluesky response had no uri' };
  } catch (error) {
    logger.error('Bluesky post failed', { error });
    return { ok: false, error: `Bluesky exception: ${(error as Error).message}` };
  }
}
