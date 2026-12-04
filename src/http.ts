/**
 * The shared HTTP shape for every adapter.
 *
 * `fetcher` is a parameter, not a global, so a test can hand the adapter recorded fixtures instead of a
 * network. Every adapter reads only `.ok` / `.status` / `.json()` / `.text()`.
 */
import { Fetcher, ResponseLike, readBody } from './types.ts';

export interface CallOptions {
  fetcher: Fetcher;
  sleep?: (ms: number) => Promise<void>;
  /** Bounded: a poll loop always ends, and the bound is stated in the caller, not left open. */
  maxPolls?: number;
  pollIntervalMs?: number;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A named failure the caller can log safely: the platform, the step, the status, a truncated body. No token. */
export async function fail(what: string, platform: string, res: ResponseLike): Promise<string> {
  const body = await readBody(res);
  return `${platform} ${what} ${res.status}: ${body}`;
}

export async function call(
  opts: CallOptions,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array | URLSearchParams } = {},
): Promise<ResponseLike> {
  return opts.fetcher(url, {
    method: init.method ?? 'GET',
    headers: init.headers,
    body: init.body as RequestInit['body'],
  });
}

export async function json(res: ResponseLike): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}
