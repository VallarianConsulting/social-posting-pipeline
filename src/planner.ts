/**
 * The day counter and per-platform idempotency.
 *
 * The day number is the count of DISTINCT UTC days before today on which at least one platform has a
 * `posted` row. It does not depend on any one platform being enabled; failed rows and dry-run rows never
 * advance it; a retry on the same day lands on the same day number. Rows for dated posts never advance
 * it either, so a dated day neither consumes nor skips a queue slot — the queue resumes where it was.
 *
 * Per-platform idempotency is the claim in store.ts, not this read: a platform that already has a post
 * for today is not posted again.
 */
import { Store } from './store.ts';

export function utcDay(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

export interface DayState {
  /** 1-based day number for today's post. */
  dayNumber: number;
  /** Platforms that already have a posted row today (UTC). */
  postedToday: Set<string>;
}

export async function getDayState(
  store: Store,
  now = new Date(),
  excludeContentIds: ReadonlySet<string> = new Set(),
): Promise<DayState> {
  const today = utcDay(now);
  const rows = await store.readLog();
  const priorDays = new Set<string>();
  const postedToday = new Set<string>();
  for (const r of rows) {
    if (r.status !== 'posted') continue; // a failed or dry-run day never moves the counter
    const day = utcDay(r.day);
    if (day === today) {
      postedToday.add(r.platform);
    } else if (day < today && r.content_id && !excludeContentIds.has(r.content_id)) {
      priorDays.add(day);
    }
  }
  return { dayNumber: priorDays.size + 1, postedToday };
}
