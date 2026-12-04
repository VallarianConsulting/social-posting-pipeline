// Threads adapter: two-step publish (container -> wait until FINISHED -> publish).
import { logger } from '../../utils/logger';
import { readBody, type PostResult, type SocialPostInput } from './types';

const GRAPH = 'https://graph.threads.net/v1.0';

export interface ThreadsCreds {
  userId: string;
  accessToken: string;
}

export interface ThreadsOptions {
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function fail(what: string, res: Response): Promise<PostResult> {
  const body = await readBody(res);
  logger.error(`Threads ${what} error`, { status: res.status, body });
  return { ok: false, error: `Threads ${what} ${res.status}: ${body}` };
}

export async function postToThreads(
  creds: ThreadsCreds,
  input: SocialPostInput,
  opts: ThreadsOptions = {},
): Promise<PostResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const interval = opts.pollIntervalMs ?? 2000;
  const maxPolls = opts.maxPolls ?? 10;
  try {
    const params = new URLSearchParams({ text: input.text, access_token: creds.accessToken });
    if (input.imageUrl) {
      params.set('media_type', 'IMAGE');
      params.set('image_url', input.imageUrl);
    } else {
      params.set('media_type', 'TEXT');
    }
    const create = await fetch(`${GRAPH}/${creds.userId}/threads`, { method: 'POST', body: params });
    if (!create.ok) return fail('container', create);
    const { id: containerId } = (await create.json()) as { id?: string };
    if (!containerId) return { ok: false, error: 'Threads container response had no id' };

    // Wait for the container to be ready (docs recommend ~30s for media; poll status).
    let status = '';
    for (let i = 0; i < maxPolls; i++) {
      const st = await fetch(
        `${GRAPH}/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(creds.accessToken)}`,
      );
      if (!st.ok) return fail('status', st);
      const body = (await st.json()) as { status?: string; error_message?: string };
      status = body.status || '';
      if (status === 'FINISHED') break;
      if (status === 'ERROR' || status === 'EXPIRED') {
        logger.error('Threads container failed', { status, message: body.error_message });
        return { ok: false, error: `Threads container ${status}: ${body.error_message ?? ''}` };
      }
      await sleep(interval);
    }
    if (status !== 'FINISHED') return { ok: false, error: `Threads container not ready after wait (status=${status})` };

    const pub = await fetch(`${GRAPH}/${creds.userId}/threads_publish`, {
      method: 'POST',
      body: new URLSearchParams({ creation_id: containerId, access_token: creds.accessToken }),
    });
    if (!pub.ok) return fail('publish', pub);
    const { id } = (await pub.json()) as { id?: string };
    return id ? { ok: true, id } : { ok: false, error: 'Threads publish response had no id' };
  } catch (error) {
    logger.error('Threads post failed', { error });
    return { ok: false, error: `Threads exception: ${(error as Error).message}` };
  }
}
