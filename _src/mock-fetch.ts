// Shared fetch-response mock type for tests that stub `global.fetch`.
//
// Every service in this repo that reads a fetch response only ever touches
// `.ok` / `.status` / `.statusText` / `.json()` / `.text()` — never the rest
// of the DOM `Response` shape (headers, redirected, body stream, clone(), …).
// This is that real, minimal contract, typed once, so a test-double object
// literal can be cast to it directly instead of `as any` at every call site.
// `statusText` / `json` / `text` are optional because a given code path only
// ever reads whichever of them it actually needs.
export interface MockFetchResponse {
  ok: boolean;
  status: number;
  statusText?: string;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
}
