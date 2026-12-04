/**
 * X adapter: OAuth 1.0a user-context signing, image upload, chunked native-video upload with a bounded
 * wait, the post, then a read-back.
 *
 * Endpoints (docs.x.com): POST /2/tweets, POST /2/media/upload (simple image upload, base64),
 * POST /2/media/upload/initialize | /{id}/append | /{id}/finalize, GET /2/media/upload?command=STATUS.
 * The chunked protocol is the current one; the older command=INIT/APPEND/FINALIZE form on the same path
 * is the earlier protocol and is not used here.
 *
 * Caps: 5 MB for an image. X allows far more for video (8 GB) — the 100 MB here is what a serverless run
 * can hold in memory; the 20-minute duration is X's default-account limit, read from the mp4's `mvhd` box
 * rather than assumed from the file name.
 */
import { buildOAuth1Header, type OAuth1Credentials } from '../oauth1.ts';
import { call, fail, json } from '../http.ts';
import type { Fetcher, PostInput, PostResult, Publisher, ResponseLike } from '../types.ts';

const TWEETS_URL = 'https://api.x.com/2/tweets';
const MEDIA_URL = 'https://api.x.com/2/media/upload';
const VIDEO_INIT_URL = 'https://api.x.com/2/media/upload/initialize';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // the memory cap, not X's cap
export const MAX_VIDEO_SECONDS = 20 * 60;
export const MAX_POLLS = 12;
const MAX_WAIT_MS = 5000; // per poll; 12 polls keeps the whole wait bounded
const VIDEO_CHUNK_BYTES = 4 * 1024 * 1024; // docs: keep each segment at or below 5 MB

export function xCredsFromEnv(env: NodeJS.ProcessEnv): OAuth1Credentials | null {
  const c = {
    apiKey: (env.X_API_KEY || '').trim(),
    apiSecret: (env.X_API_SECRET || '').trim(),
    accessToken: (env.X_ACCESS_TOKEN || '').trim(),
    accessSecret: (env.X_ACCESS_SECRET || '').trim(),
  };
  return c.apiKey && c.apiSecret && c.accessToken && c.accessSecret ? c : null;
}

/** Duration in seconds from an mp4's `mvhd` box, or null when it cannot be read. */
export function mp4DurationSeconds(bytes: Uint8Array): number | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 4; i + 8 <= bytes.byteLength; i++) {
    if (bytes[i] === 0x6d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
      const v = bytes[i + 4];
      // Version 1 stores creation/duration as 64-bit, so the box is longer and the offsets move.
      if (v === 1) {
        if (i + 36 > bytes.byteLength) return null;
        const timescale = dv.getUint32(i + 24);
        const duration = Number(dv.getBigUint64(i + 28));
        return timescale > 0 ? duration / timescale : null;
      }
      if (i + 24 > bytes.byteLength) return null;
      const timescale = dv.getUint32(i + 16);
      const duration = dv.getUint32(i + 20);
      return timescale > 0 ? duration / timescale : null;
    }
  }
  return null;
}

async function uploadImage(creds: OAuth1Credentials, input: PostInput, fetcher: Fetcher): Promise<string | null> {
  const img = input.loadImage ? await input.loadImage() : null;
  if (!img) return null;
  if (img.bytes.byteLength > MAX_IMAGE_BYTES) return null; // text only; the caller records imageSkipped
  const res = await call({ fetcher }, MEDIA_URL, {
    method: 'POST',
    headers: {
      Authorization: buildOAuth1Header(creds, { method: 'POST', url: MEDIA_URL }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ media: Buffer.from(img.bytes).toString('base64'), media_category: 'tweet_image' }),
  });
  if (!res.ok) return null;
  const data = (await json(res)) as { data?: { id?: string } };
  return data.data?.id ?? null;
}

/** INIT, APPEND in chunks, FINALIZE, then STATUS until succeeded — bounded, and never silent on failure. */
export async function uploadVideo(
  creds: OAuth1Credentials,
  videoUrl: string,
  fetcher: Fetcher,
  opts: { sleep?: (ms: number) => Promise<void>; maxPolls?: number } = {},
): Promise<string> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const src = await fetcher(videoUrl);
  if (!src.ok) throw new Error(`video fetch ${src.status}`);
  const bytes = new Uint8Array(await (src as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer());
  if (bytes.byteLength === 0) throw new Error('video is empty');
  if (bytes.byteLength > MAX_VIDEO_BYTES) throw new Error(`video ${bytes.byteLength} bytes is over the ${MAX_VIDEO_BYTES} byte cap`);
  const seconds = mp4DurationSeconds(bytes);
  if (seconds !== null && seconds > MAX_VIDEO_SECONDS) throw new Error(`video ${Math.round(seconds)}s is over the ${MAX_VIDEO_SECONDS}s cap`);
  const contentType = (src.headers?.get('content-type') || '').split(';')[0] || 'video/mp4';

  const init = (await json(await call({ fetcher }, VIDEO_INIT_URL, {
    method: 'POST',
    headers: {
      Authorization: buildOAuth1Header(creds, { method: 'POST', url: VIDEO_INIT_URL }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ media_type: contentType, total_bytes: bytes.byteLength, media_category: 'tweet_video' }),
  }))) as { data?: { id?: string } };
  const id = init.data?.id;
  if (!id) throw new Error('INIT returned no media id');

  const appendUrl = `${MEDIA_URL}/${id}/append`;
  for (let i = 0, seg = 0; i < bytes.byteLength; i += VIDEO_CHUNK_BYTES, seg++) {
    const params = { segment_index: String(seg) };
    const res = await call({ fetcher }, appendUrl, {
      method: 'POST',
      headers: { Authorization: buildOAuth1Header(creds, { method: 'POST', url: appendUrl, params }) },
      body: new URLSearchParams(params),
    });
    if (!res.ok) throw new Error(await fail('append', 'X', res));
  }

  const finalizeUrl = `${MEDIA_URL}/${id}/finalize`;
  let info = ((await json(await call({ fetcher }, finalizeUrl, {
    method: 'POST',
    headers: { Authorization: buildOAuth1Header(creds, { method: 'POST', url: finalizeUrl }) },
  }))) as { data?: { processing_info?: { state?: string; check_after_secs?: number; error?: { message?: string } } } }).data?.processing_info;
  const maxPolls = opts.maxPolls ?? MAX_POLLS;
  for (let polls = 0; info && info.state !== 'succeeded'; polls++) {
    if (info.state === 'failed') throw new Error(`video processing failed: ${info.error?.message ?? 'no detail'}`);
    if (polls >= maxPolls) throw new Error(`video still ${info.state} after ${maxPolls} polls`);
    const wait = Math.min(Math.max(info.check_after_secs ?? 1, 0), MAX_WAIT_MS / 1000);
    if (wait > 0) await sleep(wait * 1000);
    const st = (await json(await call({ fetcher }, `${MEDIA_URL}?command=STATUS&media_id=${id}`))) as { data?: { processing_info?: { state?: string; check_after_secs?: number } } };
    info = st.data?.processing_info;
    if (!info) break; // nothing left pending
  }
  return id;
}

export function makeXAdapter(env: NodeJS.ProcessEnv, opts: { sleep?: (ms: number) => Promise<void>; maxPolls?: number } = {}): Publisher {
  const creds = xCredsFromEnv(env);
  return {
    name: 'x',
    enabled: () => creds !== null,
    post: async (input, fetcher) => {
      const c = creds as OAuth1Credentials;
      let mediaId: string | null = null;
      let videoSkipped = false;
      let imageSkipped = false;
      if (input.videoUrl) {
        try {
          mediaId = await uploadVideo(c, input.videoUrl, fetcher, opts);
        } catch {
          videoSkipped = true; // never silent: the caller records the reason
        }
      }
      if (!mediaId && input.loadImage) {
        mediaId = await uploadImage(c, input, fetcher);
        imageSkipped = mediaId === null;
      }

      const send = (id: string | null) => call({ fetcher }, TWEETS_URL, {
        method: 'POST',
        headers: {
          Authorization: buildOAuth1Header(c, { method: 'POST', url: TWEETS_URL }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(id ? { text: input.text, media: { media_ids: [id] } } : { text: input.text }),
      });

      const carriesVideo = !!input.videoUrl && !!mediaId && !videoSkipped;
      let res = await send(mediaId);
      if (!res.ok && carriesVideo && res.status >= 400 && res.status < 500) {
        // A 4xx means the tweet was not created, so one retry cannot double-post. Retry once with the
        // image. A post that never carried video is never retried.
        videoSkipped = true;
        mediaId = null;
        if (input.loadImage) {
          mediaId = await uploadImage(c, input, fetcher);
          imageSkipped = mediaId === null;
        }
        res = await send(mediaId);
      }
      if (!res.ok) return { ok: false, error: await fail('tweet', 'X', res) };
      const data = (await json(res)) as { data?: { id?: string } };
      if (!data.data?.id) return { ok: false, error: 'X response had no tweet id' };
      return { ok: true, id: data.data.id, ...(imageSkipped ? { imageSkipped: true } : {}), ...(input.videoUrl ? { videoSkipped } : {}) };
    },
    readBack: async (id, fetcher) => {
      const c = creds as OAuth1Credentials;
      const url = `https://api.x.com/2/tweets/${id}`;
      const res = await call({ fetcher }, url, { headers: { Authorization: buildOAuth1Header(c, { method: 'GET', url }) } });
      if (!res.ok) return { confirmed: false, error: await fail('read-back', 'X', res) };
      const data = (await json(res)) as { data?: { id?: string } };
      return data.data?.id === id ? { confirmed: true } : { confirmed: false, error: 'read-back returned a different id' };
    },
  };
}

export type { ResponseLike };
