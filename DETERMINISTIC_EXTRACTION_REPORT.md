# DETERMINISTIC_EXTRACTION_REPORT.md

## 1. Exact Root Causes of Non-Deterministic / Partial Captures

1. **Weak Prefix Fingerprint Collisions:** Previous `fingerprintMessage()` hashed only `role + length + first 120 chars + attachmentCount`, allowing distinct messages with shared prefixes to collide and drop.
2. **Scroll Discovery Order Corruption:** Previous `traverseAndCollectTranscript()` harvested at the user's arbitrary initial `scrollTop` *before* scrolling to `scrollTop = 0`, inserting messages out of chronological order into a `Map`.
3. **No 60-Second Readiness Gate:** Previous capture ran with a `120ms` wait and no multi-scan stabilization requirement, causing slow-hydrating turns to produce fluctuating counts (`10` vs `8` messages).
4. **Duplicate Image Counting in `extensionBridge.ts`:** `htmlAdapter.importText(raw.html)` extracted every `<img>` tag AND `extensionBridge.ts` pushed a *second* `image` block for every entry in `raw.attachments`, inflating image counts.

## 2. Fixes Implemented

- **[capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js)**:
  - **60-Second Loading-Readiness Gate:** Requires `3` consecutive identical stable scans with zero active streaming indicators inside the transcript root; otherwise aborts cleanly with `"Conversation is not fully loaded. Please wait for ChatGPT to finish loading and try again."`
  - **FNV-1a 64-Bit Full-Content Hash:** Hashes canonicalized `role + full text + sorted media URLs`.
  - **Top-to-Bottom Overlap-Anchor Merge:** Jumps to `scrollTop = 0` first and merges overlapping scroll windows relative to anchor neighbors—never by discovery order.
  - **Unique Image Collection:** Deduplicates `<img>` URLs per message.
  - **Deterministic Capture Manifest:** Records `conversationId`, `sourceUrl`, `captureTimestamp`, `sourceMessageIds`, `orderedMessageFingerprints`, `userMessageCount`, `assistantMessageCount`, `totalMessageCount`, `reachedBeginning`, `reachedEnd`, `loadingCompleted`, `traversalCompleted`, `duplicateCount`, `status`, `completenessReasons`, and deterministic `contentHash` (excluding volatile timestamps).
- **[extensionBridge.ts](file:///c:/Users/mandy/Downloads/extracter/src/importers/extensionBridge.ts)**:
  - Deduplicates `raw.attachments` against `originalUrl`/`src` already extracted by `htmlAdapter` from `<img>` tags so each image produces exactly one canonical `image` block.

## 3. Regression Tests Verified

- [deterministicCapture.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/deterministicCapture.test.ts):
  - **10 consecutive captures** produce identical `contentHash`, `totalMessageCount`, `userMessageCount`, `assistantMessageCount`, and `orderedMessageFingerprints`.
  - **Zero duplicate image counting** confirmed (`images === 1`).
  - **Distinct messages sharing a 140-character prefix** are both preserved with distinct hashes.

## 4. Live Browser Validation Step

Reload **EXTRACTER — Shared ChatGPT Capture** in `chrome://extensions`, open `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91`, and run **3 consecutive captures** to confirm identical counts, order, and `contentHash`.


## 5. Hard Stability Gate Update (Defense in Depth)

- **`browser-extension/capture.js`:** Upgraded to **5 consecutive stable scans spaced 1s apart** (up to 60s max wait). Aborts with `CONVERSATION_STILL_LOADING` and *"ChatGPT is still generating or loading this conversation. Wait until it finishes, then capture again."* if active streaming, `timedOut`, `!reachedBeginning`, or `!reachedEnd` occurs during pre-capture or post-traversal verification.
- **`src/importers/extensionBridge.ts`:** Hard-rejects any payload where `completeness.incompleteDetected === true`, `manifest.loadingCompleted === false`, or `manifest.traversalCompleted === false` so unstable captures can never enter canonical UCR.
- **Tests:** Added regression tests in [deterministicCapture.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/deterministicCapture.test.ts) proving visible streaming aborts capture and incomplete/unfinished manifests are rejected by `extensionBridge`.


## 6. Separation of `CONVERSATION_STILL_LOADING` vs `TRANSCRIPT_TRAVERSAL_FAILED`

- **Root Cause:** When an idle page failed to reach `reachedEnd` (because `transcriptRoot` was not the actual scrollable element), `capture.js` lumped `timedOut || !reachedEnd` into `CONVERSATION_STILL_LOADING`.
- **Fix:**
  - Added `findActualScrollContainer(transcriptRoot)` checking computed `overflowY` and `scrollHeight > clientHeight` up to `document.scrollingElement`.
  - Added stall detection (`stalledMoves >= 3`) so non-scrolling containers fail immediately with **`TRANSCRIPT_TRAVERSAL_FAILED`** instead of waiting 60 seconds.
  - Emits full scroll diagnostics (`scrollContainerSelector`, `scrollContainerMethod`, `initialScrollTop`, `finalScrollTop`, `scrollHeight`, `clientHeight`, `maxScrollTop`, `scrollAttempts`, `successfulScrollMoves`, `scrollStalled`, `newMessagesPerPass`, `firstDiscoveredMessageId`, `lastDiscoveredMessageId`).


## 7. Instant Scroll-to-Top & Boundary Verification Fix

- **Root Cause:** Real browser diagnostic (`initialScrollTop: 121366`, `scrollHeight: 145167`, `clientHeight: 1039`, `reachedBeginning: false`, `reachedEnd: true`, `successfulScrollMoves: 95`) showed that setting `scroller.scrollTop = 0` once with a `250ms` wait did not finish jumping to `0` under smooth scrolling before starting the downward pass.
- **Fix (`browser-extension/capture.js`):** Added `setScrollInstant(el, topValue)` using `scrollTo({ top, behavior: 'instant' })`, loop-verifies `curTop <= 4` (up to `12` attempts with stability check) before beginning top→bottom collection, and logs `beginningScrollTop`, `endReachedScrollTop`, `restoredFinalScrollTop`, and `topAttempts`.
