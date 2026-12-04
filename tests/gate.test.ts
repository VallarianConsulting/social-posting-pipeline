import { describe, it, expect } from 'vitest';
import { isApproved, approvedQueue, datedPostsForToday, selectTodaysPost, postingEnabled } from '../src/gate.ts';
import library from '../fixtures/library.json';
import type { LibraryPost } from '../src/types.ts';

const posts = library.posts as LibraryPost[];
const NOW = new Date('2026-12-04T14:00:00Z');

describe('the approval gate fails closed', () => {
  it('a post with no approval date or no approver is not approved', () => {
    expect(isApproved(posts[1], NOW)).toBe(false);
    expect(isApproved({ ...posts[0], approved_by: '   ' }, NOW)).toBe(false);
  });

  it('a date that is not a date, a boolean, or a future date is not approval', () => {
    for (const bad of ['not a date', 'true', '2026-13-40', '2026-12-05']) {
      expect(isApproved({ ...posts[0], approved_at: bad }, NOW)).toBe(false);
    }
    expect(isApproved({ ...posts[0], approved_by: true as unknown as string }, NOW)).toBe(false);
  });

  it('unapproved posts are skipped, not burned: the queue is only what is approved, in day order', () => {
    const q = approvedQueue(posts, NOW).map((p) => p.id);
    expect(q).toEqual(['p-1', 'p-3']); // p-2 is unapproved, p-4 is dated and never enters the queue
    // On a day with no dated post, day 2 of the queue is the second approved post.
    const notTodaysDate = new Date('2026-12-05T14:00:00Z');
    expect(selectTodaysPost(posts, 2, notTodaysDate)?.post.id).toBe('p-3');
  });

  it("a dated post is today's post and the queue is not consumed by it", () => {
    const today = selectTodaysPost(posts, 5, NOW);
    expect(today?.post.id).toBe('p-4');
    expect(today?.dated).toBe(true);
  });

  it('two posts dated for the same day is a library mistake: the lowest day posts and the others are named', () => {
    const clash = [
      { ...posts[3] },
      { ...posts[3], id: 'p-5', day: 9, post_on: '2026-12-04' },
    ];
    const picked = selectTodaysPost(clash, 1, NOW);
    expect(picked?.post.id).toBe('p-4');
    expect(picked?.collisions.map((c) => c.id)).toEqual(['p-5']);
    expect(datedPostsForToday(posts, NOW).length).toBe(1);
  });

  it('the master switch fails closed', () => {
    expect(postingEnabled({})).toBe(false);
    expect(postingEnabled({ SOCIAL_POSTING_ENABLED: 'TRUE ' })).toBe(true);
    expect(postingEnabled({ SOCIAL_POSTING_ENABLED: 'yes' })).toBe(false);
  });
});
