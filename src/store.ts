/**
 * The store behind an interface, so the pipeline can be tested without a database.
 *
 * `claim` is the whole double-post guard: a run takes the slot for a run-day, a platform and a post
 * BEFORE it posts. The unique key is what makes one post per slot, and the claim survives a failed log
 * write — which is the case the old code could not handle: a post that went out but was never recorded
 * would be posted again by a retry.
 *
 * `schema.sql` is the production shape; `MemoryStore` is the same rule, in a Map, for tests.
 */

export interface ClaimKey {
  day: string;
  platform: string;
  contentId: string;
}

export type ClaimStatus = 'claimed' | 'posted' | 'failed';

export interface ClaimRow extends ClaimKey {
  owner: string;
  status: ClaimStatus;
  claimed_at: string;
}

export interface LogRow {
  day: string;
  platform: string;
  content_id: string;
  /** 'dry_run' rows exist for tracking and never advance the day counter. */
  status: 'posted' | 'failed' | 'dry_run';
  external_id: string | null;
  /** Read-back result. Recorded separately from the post itself: a post that went out is still recorded even when the confirmation read fails. */
  confirmed: boolean;
  run_id: string;
}

export type ClaimOutcome = { won: true; row: ClaimRow } | { won: false; row: ClaimRow };

export interface Store {
  /**
   * Take the slot. Won when no row exists, or when the existing row is a failed claim (a post that
   * failed created nothing, so the slot is releasable). Lost when someone else holds it or when it
   * already produced a post.
   */
  claim(key: ClaimKey, owner: string, now?: Date): Promise<ClaimOutcome>;
  /** Record what the run that holds the claim actually did. Only the owner may settle it. */
  settle(key: ClaimKey, owner: string, status: ClaimStatus): Promise<void>;
  log(row: LogRow): Promise<void>;
  readLog(): Promise<LogRow[]>;
  readClaim(key: ClaimKey): Promise<ClaimRow | null>;
}

/** Same rule, no database. The key is a Map key, so a second claimer cannot create a second row. */
export class MemoryStore implements Store {
  private claims = new Map<string, ClaimRow>();
  private rows: LogRow[] = [];

  private static k(key: ClaimKey): string {
    return `${key.day}|${key.platform}|${key.contentId}`;
  }

  async claim(key: ClaimKey, owner: string, now = new Date()): Promise<ClaimOutcome> {
    const existing = this.claims.get(MemoryStore.k(key));
    if (!existing) {
      const row: ClaimRow = { ...key, owner, status: 'claimed', claimed_at: now.toISOString() };
      this.claims.set(MemoryStore.k(key), row);
      return { won: true, row };
    }
    if (existing.status === 'failed') {
      existing.owner = owner;
      existing.status = 'claimed';
      return { won: true, row: existing };
    }
    return { won: false, row: existing };
  }

  async settle(key: ClaimKey, owner: string, status: ClaimStatus): Promise<void> {
    const row = this.claims.get(MemoryStore.k(key));
    if (!row) throw new Error(`settle: no claim for ${key.day}/${key.platform}/${key.contentId}`);
    if (row.owner !== owner) throw new Error(`settle: ${owner} does not own the claim for ${key.platform}`);
    row.status = status;
  }

  async log(row: LogRow): Promise<void> {
    this.rows.push({ ...row });
  }

  async readLog(): Promise<LogRow[]> {
    return [...this.rows];
  }

  async readClaim(key: ClaimKey): Promise<ClaimRow | null> {
    return this.claims.get(MemoryStore.k(key)) ?? null;
  }
}
