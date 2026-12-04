/**
 * The shapes every part of the pipeline shares.
 *
 * The response contract is deliberately the smallest one the code actually uses — `.ok`, `.status`,
 * `.json()`, `.text()` — so a test can stand in for the network with an object literal instead of
 * `as any` at every call site. Nothing here touches the rest of the DOM `Response` shape.
 */

/** A post as it is stored in the content library. Approval is data, not a flag in code. */
export interface LibraryPost {
  id: string;
  /** Library position. The cycling queue runs in this order. */
  day: number;
  category: string;
  /** Text for the platform whose name is used for the post (fitted per platform before sending). */
  text: string;
  hashtags: string[];
  /** ISO date or datetime, or null. A post is only eligible with a real, non-future date. */
  approved_at: string | null;
  /** Non-empty name. A post with no approver is not approved. */
  approved_by: string | null;
  /** UTC date (YYYY-MM-DD). A dated post is the day's post on that date and never enters the queue. */
  post_on?: string;
  /** Only these platform keys run for this post. Absent means every configured platform. */
  platforms?: string[];
  /** A post that needs an image must carry one; the pipeline never posts an invented one. */
  needs_media?: boolean;
  media?: { image_url: string; alt: string } | null;
  /** Public https mp4 URL, posted as native video where the platform supports it. */
  video?: string;
}

/** What an adapter is given. The text is already fitted to that platform's limit. */
export interface PostInput {
  text: string;
  imageUrl?: string;
  altText?: string;
  videoUrl?: string;
  /** Fetches the image bytes once and shares them across adapters. */
  loadImage?: () => Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

/** The result of one platform call. Every field is safe to log: no token, no secret. */
export interface PostResult {
  ok: boolean;
  /** The id the platform gave the post, in its own shape (a tweet id, an AT-Proto uri, a Graph id). */
  id?: string;
  error?: string;
  imageSkipped?: boolean;
  videoSkipped?: boolean;
  /** Read-back: whether the post is actually there. Unknown is a separate answer from false. */
  confirmed?: boolean;
  confirmError?: string;
}

/** The smallest response shape the pipeline reads. A test double satisfies it directly. */
export interface ResponseLike {
  ok: boolean;
  status: number;
  statusText?: string;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
  /** Only the video path reads a content-type header, so this is optional. */
  headers?: { get: (name: string) => string | null };
  /** Only the video path reads the body bytes. */
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<ResponseLike>;

/** Truncated response body for logs, never a full page. */
export async function readBody(res: ResponseLike, max = 500): Promise<string> {
  try {
    return (await res.text()).slice(0, max);
  } catch {
    return '<unreadable body>';
  }
}

/** One adapter behind the shared interface: post, then read it back. */
export interface Publisher {
  name: string;
  /** False when credentials are missing or the platform is not opted in: nothing is sent and nothing is logged. */
  enabled(): boolean;
  post(input: PostInput, fetcher: Fetcher): Promise<PostResult>;
  /** Read the post back from the platform. A failed read is `confirmed: false`, never an assumed success. */
  readBack(id: string, fetcher: Fetcher): Promise<{ confirmed: boolean; error?: string }>;
}
