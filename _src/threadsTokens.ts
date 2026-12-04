// Threads long-lived token storage + refresh. The token lives in the DB
// (table social_tokens, service_role only), never in env or client code.
// Docs: GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=...
// Token must be >= 24h old and unexpired; refresh grants 60 more days.
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../../utils/logger';
import { readBody } from './types';

export const THREADS_REFRESH_WITHIN_DAYS = 10;
const DAY_MS = 86_400_000;

export interface ThreadsTokenRow {
  access_token: string;
  expires_at: string;
  refreshed_at: string | null;
}

export async function loadThreadsToken(db: SupabaseClient): Promise<ThreadsTokenRow | null> {
  const { data, error } = await db
    .from('social_tokens')
    .select('access_token, expires_at, refreshed_at')
    .eq('platform', 'threads')
    .maybeSingle();
  if (error) {
    logger.error('Threads token load failed', { error });
    return null;
  }
  return (data as ThreadsTokenRow | null) ?? null;
}

/**
 * Refreshes the token when under THREADS_REFRESH_WITHIN_DAYS of expiry.
 * Returns the token row to use (refreshed if it worked, else the existing one).
 * A refresh failure is logged loudly but does not stop a post with a still-valid token.
 */
export async function ensureFreshThreadsToken(
  db: SupabaseClient,
  row: ThreadsTokenRow,
  now = Date.now(),
): Promise<ThreadsTokenRow> {
  const msLeft = new Date(row.expires_at).getTime() - now;
  if (msLeft > THREADS_REFRESH_WITHIN_DAYS * DAY_MS) return row;
  if (msLeft <= 0) {
    logger.error('Threads token EXPIRED; reseed social_tokens with a new long-lived token', { expires_at: row.expires_at });
    return row;
  }
  try {
    const url = new URL('https://graph.threads.net/refresh_access_token');
    url.searchParams.set('grant_type', 'th_refresh_token');
    url.searchParams.set('access_token', row.access_token);
    const res = await fetch(url);
    if (!res.ok) {
      logger.error('Threads token refresh failed', { status: res.status, body: await readBody(res) });
      return row;
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token || !data.expires_in) {
      logger.error('Threads token refresh returned no token');
      return row;
    }
    const fresh: ThreadsTokenRow = {
      access_token: data.access_token,
      expires_at: new Date(now + data.expires_in * 1000).toISOString(),
      refreshed_at: new Date(now).toISOString(),
    };
    const { error } = await db.from('social_tokens').update(fresh).eq('platform', 'threads');
    if (error) logger.error('Threads token persist failed', { error });
    logger.info('Threads token refreshed', { expires_at: fresh.expires_at });
    return fresh;
  } catch (error) {
    logger.error('Threads token refresh exception', { error });
    return row;
  }
}
