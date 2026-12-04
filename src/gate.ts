/**
 * The approval gate. It fails closed: a post is eligible only when it carries a real, non-future
 * approval date AND a non-empty approver. Anything else — null, missing, a non-date string, a boolean,
 * a future date, no approver — is not approved.
 *
 * Selection: the approved, undated posts in library `day` order form the cycling queue. A post with a
 * `post_on` date is the day's post on that date and never enters the queue, whether or not its date has
 * come — a mistyped date must not leak a one-off post into the daily cycle. Unapproved posts are
 * skipped, not burned: they never take a slot.
 */
import type { LibraryPost } from './types.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** The master switch. Unset or anything but "true" means off: forgetting the variable must never post. */
export function postingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SOCIAL_POSTING_ENABLED || '').trim().toLowerCase() === 'true';
}

export function isApproved(post: LibraryPost, now: Date = new Date()): boolean {
  const at = post.approved_at;
  const by = post.approved_by;
  if (typeof at !== 'string' || !ISO_DATE_RE.test(at.trim())) return false;
  const t = Date.parse(at.trim().replace(' ', 'T'));
  if (Number.isNaN(t)) return false;
  if (t > now.getTime()) return false; // a date-only value approves from the start of that UTC day
  if (typeof by !== 'string' || by.trim() === '') return false;
  return true;
}

export function isDated(post: LibraryPost): boolean {
  return typeof post.post_on === 'string' && post.post_on.trim() !== '';
}

function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Approved, undated posts in library order: the cycling queue. */
export function approvedQueue<T extends LibraryPost>(posts: readonly T[], now: Date = new Date()): T[] {
  return posts.filter((p) => isApproved(p, now) && !isDated(p)).sort((a, b) => a.day - b.day);
}

/** Approved posts dated for today, lowest `day` first. More than one is a library mistake: the caller posts the first and names the others. */
export function datedPostsForToday<T extends LibraryPost>(posts: readonly T[], now: Date = new Date()): T[] {
  const today = utcDate(now);
  return posts
    .filter((p) => isApproved(p, now) && typeof p.post_on === 'string' && p.post_on.trim() === today)
    .sort((a, b) => a.day - b.day);
}

/**
 * Today's post. A dated post for today wins; otherwise the queue rule applies. `dated` tells the caller
 * which rule fired, because the day counter ignores dated posts (planner.ts).
 */
export function selectTodaysPost<T extends LibraryPost>(
  posts: readonly T[],
  dayNumber: number,
  now: Date = new Date(),
): { post: T; dated: boolean; collisions: T[] } | null {
  const dated = datedPostsForToday(posts, now);
  if (dated.length > 0) return { post: dated[0], dated: true, collisions: dated.slice(1) };
  const queue = approvedQueue(posts, now);
  if (queue.length === 0) return null;
  const n = Number.isFinite(dayNumber) && dayNumber >= 1 ? Math.floor(dayNumber) : 1;
  return { post: queue[(n - 1) % queue.length], dated: false, collisions: [] };
}
