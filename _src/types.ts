export interface SocialPostInput {
  /** Already fitted to the platform's limit by the caller. */
  text: string;
  /** Public https URL of the branded image (for platforms that fetch it themselves). */
  imageUrl?: string;
  /** Alt text for the image. */
  altText?: string;
  /** Public https URL of an mp4 for native video (X only today); the adapter falls back to the image when it cannot post it. */
  videoUrl?: string;
  /** Lazily fetches the image bytes once and shares them across adapters. */
  loadImage?: () => Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export interface PostResult {
  ok: boolean;
  id?: string;
  /** Short reason, safe to log (never contains a secret). */
  error?: string;
  /** True when the post went out without the image. */
  imageSkipped?: boolean;
  /** True when a video was requested but the post went out without it (image or text instead). */
  videoSkipped?: boolean;
}

/** Truncated response body for logs. */
export async function readBody(res: Response, max = 500): Promise<string> {
  try {
    return (await res.text()).slice(0, max);
  } catch {
    return '<unreadable body>';
  }
}
