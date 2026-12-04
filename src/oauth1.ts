/**
 * OAuth 1.0a HMAC-SHA1 request signing (RFC 5849) for X API user-context calls.
 *
 * Hand-rolled on node:crypto instead of a dependency: for what is one HMAC, a library adds a
 * dependency tree. The output is pinned against X's published signature example in
 * `tests/oauth1.test.ts` — a signing module is only trustworthy when its output matches the spec,
 * not when it looks reasonable.
 */
import { createHmac, randomBytes } from 'node:crypto';

export interface OAuth1Credentials {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
}

/** RFC 3986 percent-encoding. `encodeURIComponent` leaves !*'() unescaped, which the spec does not. */
export function pct(s: string): string {
  return encodeURIComponent(s).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

export interface SignOptions {
  method: string;
  /** URL without a query string. */
  url: string;
  /** Query-string and form-encoded body params only. Not a JSON or multipart body. */
  params?: Record<string, string>;
  nonce?: string;
  timestamp?: string;
}

/** The value for the Authorization header. */
export function buildOAuth1Header(creds: OAuth1Credentials, opts: SignOptions): string {
  const oauth: Record<string, string> = {
    oauth_consumer_key: creds.apiKey,
    oauth_nonce: opts.nonce ?? randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: opts.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_token: creds.accessToken,
    oauth_version: '1.0',
  };
  const all = { ...(opts.params ?? {}), ...oauth };
  const paramString = Object.entries(all)
    .map(([k, v]) => [pct(k), pct(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const base = [opts.method.toUpperCase(), pct(opts.url), pct(paramString)].join('&');
  const key = `${pct(creds.apiSecret)}&${pct(creds.accessSecret)}`;
  const signature = createHmac('sha1', key).update(base).digest('base64');
  const header = { ...oauth, oauth_signature: signature };
  return (
    'OAuth ' +
    Object.entries(header)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${pct(k)}="${pct(v)}"`)
      .join(', ')
  );
}
