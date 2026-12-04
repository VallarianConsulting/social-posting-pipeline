import { describe, it, expect } from 'vitest';
import { getDayState } from '../src/planner.ts';
import { MemoryStore, type LogRow } from '../src/store.ts';

const row = (day: string, platform: string, status: LogRow['status'], contentId: string): LogRow => ({
  day, platform, content_id: contentId, status, external_id: null, confirmed: true, run_id: 'r',
});
const NOW = new Date('2026-12-04T14:00:00Z');

describe('the day counter', () => {
  it('counts distinct UTC days with a posted row, not rows', async () => {
    const store = new MemoryStore();
    for (const r of [row('2026-12-01', 'x', 'posted', 'p-1'), row('2026-12-01', 'bluesky', 'posted', 'p-1'), row('2026-12-02', 'x', 'posted', 'p-3')]) await store.log(r);
    const s = await getDayState(store, NOW);
    expect(s.dayNumber).toBe(3); // two distinct days, three rows
  });

  it('a failed day and a dry-run day never advance it', async () => {
    const store = new MemoryStore();
    for (const r of [row('2026-12-01', 'x', 'posted', 'p-1'), row('2026-12-02', 'x', 'failed', 'p-2'), row('2026-12-03', 'dry_run', 'dry_run', 'p-3')]) await store.log(r);
    expect((await getDayState(store, NOW)).dayNumber).toBe(2);
  });

  it('a same-day retry resolves to the same day', async () => {
    const store = new MemoryStore();
    await store.log(row('2026-12-03', 'x', 'posted', 'p-1'));
    const first = await getDayState(store, NOW);
    await store.log(row('2026-12-04', 'x', 'posted', 'p-3')); // the post that went out today
    const second = await getDayState(store, NOW);
    expect(first.dayNumber).toBe(second.dayNumber);
    expect(second.postedToday.has('x')).toBe(true);
  });

  it('a dated day neither consumes nor skips a queue slot', async () => {
    const store = new MemoryStore();
    await store.log(row('2026-12-01', 'x', 'posted', 'p-1'));
    await store.log(row('2026-12-02', 'x', 'posted', 'p-4')); // the dated post's row
    const s = await getDayState(store, NOW, new Set(['p-4']));
    expect(s.dayNumber).toBe(2); // only the undated day counts
  });
});
