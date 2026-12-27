# FULL_CONVERSATION_CAPTURE_REPORT.md

## 1. Exact Root Cause

`browser-extension/capture.js` previously performed only a **single static DOM snapshot** of `div.thread-scroll-container`. On long ChatGPT shared conversations that use lazy rendering or incremental mounting inside the scroll container, messages outside the current scroll viewport were never visited and therefore missing from the capture.

## 2. Implementation Changes

- **`browser-extension/capture.js`**:
  - Added `traverseAndCollectTranscript(root)` that scrolls `div.thread-scroll-container` (never `window`) from `scrollTop = 0` down to the bottom in `75%` viewport increments with bounded waits (`120ms` per step, `10s` safety cap).
  - Deduplicates messages across scroll passes via stable `sourceId` or deterministic `fingerprintMessage()` (`role + textLength + prefix + attachmentCount`).
  - Restores the user's original `scrollTop` after traversal.
  - Emits explicit completeness metadata: `duplicatesRemoved`, `scrollPasses`, `reachedTop`, `reachedBottom`, `timedOut`, `status` (honestly marked **`partial`** for DOM-only captures without complete structured JSON).

## 3. Verification & Remaining Limitations

- All automated tests pass (see test run summary).
- **Real browser verification** on `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91` requires reloading `browser-extension/` in `chrome://extensions` and re-capturing to verify first/middle/final messages and persistence after refresh.
