# Social posting pipeline

A daily job that posts one approved post to several social platforms, and does not post it twice.

That second sentence is the reason this exists. In the original system the run looked up which post to
publish, sent it, and only afterwards wrote a record of what it had sent. Two things break that:

- **A retry, or two runs at the same time.** If nothing has been recorded yet, both runs pick the same
  post and both send it. A post that is on the record is not posted twice — a post that is only on the
  social network, or whose record write failed, is posted again.
- **A run that reports success it cannot prove.** Sending a post and reading it back are different things,
  and a report that says "posted" when the read failed is not telling the truth.

So the run takes the slot for a post **before** it posts, and it reads the post back **after**. The record
is for the day counter; the claim is what guarantees one post per slot.

## How it works

1. If posting is off, nothing happens — nothing is read, nothing is written. An unset flag means off.
2. The day number is the count of distinct UTC days on which a post actually went out. Failed days and
   dry-run days never move it, so a skipped day does not consume a library position.
3. Today's post is chosen: a post dated for today, otherwise the next one in the approved queue. Approval
   fails closed — a missing date, a future date, a non-date, an empty approver, all mean not approved.
4. For each platform that is enabled for this post, the run claims the slot, posts, reads the post back,
   then records what happened.
5. The result names each platform with what actually happened: posted, could-not-confirm, failed,
   already posted, or in flight with another run.

## What this handles that a simple loop does not

- **The pre-claim row.** `schema.sql` has the table; `src/store.ts` is the same rule without a database. A
  claim is taken once. A claim whose post failed is released — a failed post created nothing, so a retry
  must be allowed. A claim that succeeded keeps the slot even if the record write fails afterwards, which
  is the case the old code could not cover.
- **Read-back is a separate answer.** `unconfirmed` is not a softer success. The post went out; the
  confirmation is a different fact, and both are recorded.
- **Per-platform counting rules.** X counts a URL as 23 characters and weighs non-Latin code points as 2;
  Bluesky counts graphemes; Threads counts code points; Instagram's cap is marked unverified because Meta's
  own documentation does not state one.
- **Bounded waits.** The video upload and the container polls have a stated number of polls. A poll loop
  with no bound is a request loop that can hang a serverless run.
- **Bytes, not characters.** Bluesky facet indexes are UTF-8 byte offsets; a caption with non-ASCII
  characters shifts every offset after it.
- **Caps that come from the platform, not from the file name.** The video duration is read from the mp4
  box; the image cap is checked before any upload call is made.
- **A post that needs an image is never posted with an invented one**, and an image that is too large for
  a platform posts text only — with that stated, not dropped quietly.

## Adapters

Five: X (OAuth 1.0a signing, chunked media upload), Facebook, Instagram, Bluesky, Threads. Each one is
tested against recorded synthetic request/response fixtures in `fixtures/adapters/`, and each has a read-back.

**Live versus fixtures:** no adapter in this repository was exercised against a real account — every test
here runs against recorded synthetic fixtures, and `npm test` makes no network call. The X adapter mirrors
the behaviour of the path that posts to a real account in the system this came from (it writes the post id
back to the entry, which is what a live run does); for Facebook, Instagram, Bluesky and Threads I have no
record of a real post going out through them, so this repo proves those four only against fixtures. I am
stating what can be shown from the files, not what is likely.

## Run it

```bash
npm install
cp .env.example .env      # the values that exist decide which platforms are enabled
npm test                  # vitest, capped at 2 workers
npm run typecheck
```

`npm test` needs no network and no database: the store is behind an interface with an in-memory
implementation, and the adapters take `fetch` as a parameter.

## Test results

```
Test Files  11 passed (11)
     Tests  46 passed (46)
```

`npx tsc --noEmit` is clean. The identifier scan (`grep -rnE "VAL-|POL-|FORGE-|CLU-|vallaryn|kira|beelink|superk|mithra|/home/" .`) is empty. `gitleaks detect --no-git -s .` finds nothing — with one named exclusion in `.gitleaks.toml` for `tests/oauth1.test.ts`, whose values are X's published signature example (public documentation constants needed to pin the signer to the spec). If you want the scan clean without an exclusion, that test needs to move out of the tree.

The red-first order is in `tests/double-post.test.ts`: the two failing cases were run against the pipeline
before the pre-claim existed, and the control cases (a failed post releases its slot; a recorded post is not
posted twice) passed before and after on purpose.

## What this is not

It is not a scheduler, not a UI, and it does not build the images: it is the decision layer — which post,
whether this run is allowed to post it, and whether the post is really there afterwards. The content
library in `fixtures/library.json` is synthetic.

MIT licensed.
