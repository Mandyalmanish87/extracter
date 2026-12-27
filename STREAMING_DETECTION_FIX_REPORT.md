# STREAMING_DETECTION_FIX_REPORT.md

## 1. Exact Root Cause

In the previous `browser-extension/capture.js`:

```js
const streamingNodes = document.querySelectorAll(
  '[aria-busy="true"], .result-streaming, [data-testid*="loading"], [class*="animate-pulse"]'
);
```

This caused persistent false `"Page is still loading or streaming content"` errors because:
1. **`[class*="animate-pulse"]`** matched permanent decorative Tailwind shimmer/skeleton elements across completed pages.
2. **Global `document` scope** counted unrelated sidebar/header/footer loading states outside `<main>`.
3. **No visibility check** counted `display: none`, `visibility: hidden`, `opacity: 0`, and `aria-hidden="true"` nodes.
4. **No content-stability check** blocked capture permanently even when message text was completely static.

## 2. Changes Implemented (`browser-extension/capture.js`)

- Removed `[class*="animate-pulse"]` from streaming detection entirely.
- Added `isTrulyVisible(el)` checking `isConnected`, hidden ancestors (`[hidden]`, `[aria-hidden="true"]`), computed CSS (`display`, `visibility`, `opacity`), and non-zero bounding rect in real browsers.
- Scoped streaming checks strictly to `document.querySelector('main') || document.body`.
- Separated diagnostics into:
  - `streamingIndicators`
  - `visibleStreamingIndicators`
  - `activeStreamingIndicators` (only `.result-streaming`, `[data-testid="stop-button"]`, `[data-is-streaming="true"]`)
  - `messageContainerCount`, `userMessageCount`, `assistantMessageCount`, `documentReadyState`, `captureDecision`, `captureBlockedReason`
- Implemented bounded **Decision A / B / C / D** behavior so capture **never blocks indefinitely**:
  - **A.** No active indicators → `capture_immediate`.
  - **B.** Strong active indicator → observes text mutation briefly (`700ms` + optional `900ms`), then re-scans and captures (`capture_after_streaming_stopped` or `capture_after_wait_partial` with `incompleteDetected: true`).
  - **C.** Static/stale indicator (no text mutation) → `capture_stale_indicator_ignored` with `uncertainStreaming: true`.
  - **D.** Zero messages detected → returns classified `reasonCode` + safe diagnostics.

## 3. Automated Regression Tests

Added tests in [captureDetection.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/captureDetection.test.ts):
- Stale `animate-pulse` shimmer classes ignored (`capture_immediate`).
- Hidden `.result-streaming` / `aria-hidden` stop button / outside-`<main>` loading indicators ignored (`capture_immediate`).
- Static `.result-streaming` class captures cleanly without blocking (`capture_stale_indicator_ignored`).
- Deleted page returns `CONVERSATION_UNAVAILABLE` with full diagnostic fields.

## 4. Reload & Verify in Chrome

1. Go to `chrome://extensions` and click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Open your completed public `https://chatgpt.com/share/...` tab and click **Capture This Conversation**.
3. If zero messages are detected, click **Copy JSON** under **Safe Page Diagnostics** and share the JSON to inspect the exact live page structure.
