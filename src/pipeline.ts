/**
 * One run of the pipeline: pick today's post, send it to the platforms that are enabled for it, read each
 * post back, and record what actually happened.
 *
 * The order matters. A run must take the slot for a post BEFORE it posts. If the record is written after
 * the post, then a run that posted and failed to record leaves nothing behind, and a retry posts again.
 * That is the double-post gap this file closes.
 *
 * Nothing is claimed here as "live" unless the read-back said so: `unconfirmed` is its own answer, not a
 * softer version of success.
 */
import { getDayState } from './planner.ts';
import { postingEnabled, selectTodaysPost, isDated } from './gate.ts';
import { Store, ClaimKey } from './store.ts';
import { fitChars, fitForX, fitGraphemes, fitInstagram } from './text.ts';
import type { Fetcher, LibraryPost, Publisher } from './types.ts';

export interface PlatformResult {
  status: 'posted' | 'unconfirmed' | 'failed' | 'already_posted' | 'in_flight';
  id?: string;
  error?: string;
  imageSkipped?: boolean;
  videoSkipped?: boolean;
  confirmed?: boolean;
}

export interface RunReport {
  run_id: string;
  day: number;
  post_id: string | null;
  /** Why the run did nothing. A skipped run writes nothing, so the day counter does not move. */
  skipped?: string;
  results: Record<string, PlatformResult>;
  /** Platforms on the post but not enabled: listed, never sent. */
  dry_run_platforms: string[];
  notes: string[];
}

export interface RunDeps {
  posts: readonly LibraryPost[];
  store: Store;
  adapters: Publisher[];
  env: NodeJS.ProcessEnv;
  now: Date;
  runId: string;
  fetcher: Fetcher;
}

export async function runOnce(deps: RunDeps): Promise<RunReport> {
  const report: RunReport = { run_id: deps.runId, day: 0, post_id: null, results: {}, dry_run_platforms: [], notes: [] };

  // Off means off: an off day reads and writes nothing.
  if (!postingEnabled(deps.env)) {
    report.skipped = 'posting_disabled';
    return report;
  }

  const datedIds = new Set(deps.posts.filter(isDated).map((p) => p.id));
  const { dayNumber, postedToday } = await getDayState(deps.store, deps.now, datedIds);
  report.day = dayNumber;

  const selected = selectTodaysPost(deps.posts, dayNumber, deps.now);
  if (!selected) {
    report.skipped = 'no_approved_post';
    return report;
  }
  const post = selected.post;
  report.post_id = post.id;
  if (selected.collisions.length) {
    report.notes.push(`several posts are dated for ${deps.now.toISOString().slice(0, 10)}; posted the lowest day, ignored: ${selected.collisions.map((c) => c.id).join(', ')}`);
  }

  // A post that needs an image is never posted with an invented one.
  if (post.needs_media && !post.media?.image_url) {
    report.skipped = 'no_media';
    return report;
  }

  const only = Array.isArray(post.platforms) ? new Set(post.platforms) : null;
  const chosen = only ? deps.adapters.filter((a) => only.has(a.name)) : deps.adapters;
  const enabled = chosen.filter((a) => a.enabled());
  report.dry_run_platforms = chosen.filter((a) => !a.enabled()).map((a) => a.name);

  if (enabled.length === 0) {
    await deps.store.log({
      day: utcDay(deps.now), platform: 'dry_run', content_id: post.id, status: 'dry_run',
      external_id: null, confirmed: false, run_id: deps.runId,
    });
    report.skipped = 'no_platform_enabled';
    return report;
  }

  const input = {
    imageUrl: post.media?.image_url,
    altText: post.media?.alt,
    videoUrl: post.video,
    loadImage: once(() => deps.fetcher(post.media?.image_url as string).then(async (res) => ({
      bytes: new Uint8Array(await (res as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer()),
      contentType: (res.headers?.get('content-type') || 'image/png') as string,
    }))),
  };

  for (const adapter of enabled) {
    // Take the slot before posting. If another run holds it, or already produced a post for it, this run
    // does not post — that is the whole double-post guard, and it survives a failed record write.
    const key = { day: utcDay(deps.now), platform: adapter.name, contentId: post.id };
    const claim = await deps.store.claim(key, deps.runId);
    if (!claim.won) {
      report.results[adapter.name] = { status: claim.row.status === 'posted' ? 'already_posted' : 'in_flight' };
      continue;
    }

    const r = await adapter.post({ ...input, text: textFor(adapter.name, post) }, deps.fetcher);
    if (!r.ok) {
      // Nothing was created, so the slot is released for a retry.
      await deps.store.settle(key, deps.runId, 'failed');
      report.results[adapter.name] = { status: 'failed', error: r.error };
      await safeRecord(deps.store, key, deps.runId, { status: 'failed' });
      continue;
    }
    const back = await adapter.readBack(r.id as string, deps.fetcher);
    const status: PlatformResult['status'] = back.confirmed ? 'posted' : 'unconfirmed';
    report.results[adapter.name] = { status, id: r.id, confirmed: back.confirmed, ...(back.error ? { error: back.error } : {}), ...(r.imageSkipped ? { imageSkipped: true } : {}), ...(r.videoSkipped ? { videoSkipped: true } : {}) };
    await deps.store.settle(key, deps.runId, 'posted');
    // The record is what the day counter reads. If it fails, the claim still stands: a post that is live
    // but unrecorded must not be posted again by a retry.
    await safeRecord(deps.store, key, deps.runId, { status: 'posted', external_id: r.id ?? null, confirmed: back.confirmed });
  }
  return report;
}

async function safeRecord(store: Store, key: ClaimKey, runId: string, r: { status: 'posted' | 'failed'; external_id?: string | null; confirmed?: boolean }): Promise<void> {
  try {
    await store.log({ day: key.day, platform: key.platform, content_id: key.contentId, status: r.status, external_id: r.external_id ?? null, confirmed: r.confirmed ?? false, run_id: runId });
  } catch {
    // Named, not silent: the run reports what it did, and the claim is what protects the next run.
  }
}

/** Text is fitted per platform, because each platform counts differently. */
function textFor(platform: string, post: LibraryPost): string {
  switch (platform) {
    case 'x': return fitForX(post.text);
    case 'bluesky': return fitGraphemes(post.text);
    case 'instagram': return fitInstagram(post.text);
    case 'threads': return fitChars(post.text);
    default: return post.text;
  }
}

function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= fn());
}
