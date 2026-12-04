/**
 * Bluesky adapter (AT Protocol, no SDK): createSession, uploadBlob, createRecord, then read the record
 * back with getRecord.
 *
 * Two details that are easy to get wrong and are tested here:
 * - facet indexes are UTF-8 byte offsets, not string indices, so a non-ASCII caption shifts every offset
 *   after it. A facet built with `.length` points at the wrong characters.
 * - the image blob cap is 1,000,000 bytes; over it, the post goes out as text and that is recorded as
 *   imageSkipped rather than silently dropped.
 */
import { call, fail, json } from '../http.ts';
import type { Fetcher, PostInput, PostResult, Publisher } from '../types.ts';

const PDS = 'https://bsky.social';
export const BSKY_MAX_BLOB_BYTES = 1_000_000;

export interface BlueskyCreds {
  handle: string;
  appPassword: string;
}

export function blueskyCredsFromEnv(env: NodeJS.ProcessEnv): BlueskyCreds | null {
  const handle = (env.BSKY_HANDLE || '').trim();
  const appPassword = (env.BSKY_APP_PASSWORD || '').trim();
  return handle && appPassword ? { handle, appPassword } : null;
}

export interface LinkFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: 'app.bsky.richtext.facet#link'; uri: string }>;
}

/** Clickable-link facets, at byte offsets as the protocol requires. */
export function buildLinkFacets(text: string): LinkFacet[] {
  const facets: LinkFacet[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    const byteStart = Buffer.byteLength(text.slice(0, m.index ?? 0), 'utf8');
    facets.push({
      index: { byteStart, byteEnd: byteStart + Buffer.byteLength(url, 'utf8') },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }],
    });
  }
  return facets;
}

export function makeBlueskyAdapter(env: NodeJS.ProcessEnv): Publisher {
  const creds = blueskyCredsFromEnv(env);
  let did = '';

  return {
    name: 'bluesky',
    enabled: () => creds !== null,
    post: async (input, fetcher) => {
      const c = creds as BlueskyCreds;
      const sessionRes = await call({ fetcher }, `${PDS}/xrpc/com.atproto.server.createSession`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: c.handle, password: c.appPassword }),
      });
      if (!sessionRes.ok) return { ok: false, error: await fail('createSession', 'Bluesky', sessionRes) };
      const session = (await json(sessionRes)) as { accessJwt?: string; did?: string };
      if (!session.accessJwt || !session.did) return { ok: false, error: 'Bluesky session had no token or did' };
      did = session.did;
      const auth = { Authorization: `Bearer ${session.accessJwt}` };

      let embed: Record<string, unknown> | undefined;
      let imageSkipped = false;
      const img = input.loadImage ? await input.loadImage() : null;
      if (input.loadImage && !img) imageSkipped = true;
      if (img) {
        if (img.bytes.byteLength > BSKY_MAX_BLOB_BYTES) {
          imageSkipped = true; // over the blob cap: text only, and the run says so
        } else {
          const up = await call({ fetcher }, `${PDS}/xrpc/com.atproto.repo.uploadBlob`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': img.contentType },
            body: Buffer.from(img.bytes),
          });
          if (!up.ok) return { ok: false, error: await fail('uploadBlob', 'Bluesky', up) };
          const blob = ((await json(up)) as { blob?: unknown }).blob;
          if (!blob) return { ok: false, error: 'Bluesky uploadBlob returned no blob' };
          embed = { $type: 'app.bsky.embed.images', images: [{ alt: input.altText || '', image: blob }] };
        }
      }

      const record: Record<string, unknown> = {
        $type: 'app.bsky.feed.post',
        text: input.text,
        createdAt: new Date().toISOString(),
        langs: ['en', 'es'],
      };
      const facets = buildLinkFacets(input.text);
      if (facets.length) record.facets = facets;
      if (embed) record.embed = embed;

      const create = await call({ fetcher }, `${PDS}/xrpc/com.atproto.repo.createRecord`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: did, collection: 'app.bsky.feed.post', record }),
      });
      if (!create.ok) return { ok: false, error: await fail('createRecord', 'Bluesky', create) };
      const uri = ((await json(create)) as { uri?: string }).uri;
      return uri ? { ok: true, id: uri, ...(imageSkipped ? { imageSkipped: true } : {}) } : { ok: false, error: 'Bluesky response had no uri' };
    },
    readBack: async (uri, fetcher) => {
      const c = creds as BlueskyCreds;
      // at://did/collection/rkey — the record is read back from the same path the create returned.
      const parts = uri.replace(/^at:\/\//, '').split('/');
      const [repo, collection, rkey] = parts;
      if (!repo || !collection || !rkey) return { confirmed: false, error: 'read-back: cannot read the record from that uri' };
      const sessionRes = await call({ fetcher }, `${PDS}/xrpc/com.atproto.server.createSession`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: c.handle, password: c.appPassword }),
      });
      if (!sessionRes.ok) return { confirmed: false, error: await fail('read-back session', 'Bluesky', sessionRes) };
      const session = (await json(sessionRes)) as { accessJwt?: string; did?: string };
      const res = await call({ fetcher }, `${PDS}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(repo)}&collection=${encodeURIComponent(collection)}&rkey=${encodeURIComponent(rkey)}`, {
        headers: { Authorization: `Bearer ${session.accessJwt}` },
      });
      if (!res.ok) return { confirmed: false, error: await fail('read-back', 'Bluesky', res) };
      const data = (await json(res)) as { uri?: string };
      return data.uri === uri ? { confirmed: true } : { confirmed: false, error: 'read-back returned a different record' };
    },
  };
}
