# SHARED_PAGE_DETECTION_DEBUG_REPORT.md

## 1. Root Cause Identified

When the user tested the Chrome extension on a real `https://chatgpt.com/share/...` tab, `capture.js` failed with:

> *"No rendered conversation messages were found on this page. Wait for the shared conversation to finish loading and try again."*

Inspection of `browser-extension/capture.js` revealed four concrete causes:

1. **Single brittle DOM selector:** Only queried `[data-message-author-role]`. Modern ChatGPT shared pages frequently wrap turns in `[data-testid^="conversation-turn-"]`, `[data-turn="user"|"assistant"]`, or `main article` with screen-reader role headings (`"You said:"` / `"ChatGPT said:"`).
2. **Narrow structured-data check:** Only checked `script#__NEXT_DATA__`, missing inline React Router / Remix hydration scripts referencing `linear_conversation` or `serverResponse`.
3. **No delayed-render wait:** Executed synchronously once and exited immediately if delayed React hydration had not completed.
4. **No safe diagnostic output:** Returned a generic error with no selector counts, `readyState`, hydration hints, or copyable diagnostic JSON.

## 2. Changes Implemented

- **`browser-extension/capture.js`**:
  - Added multi-strategy **Layer A** (`__NEXT_DATA__` + inline hydration scripts containing `linear_conversation`).
  - Added multi-strategy **Layer B** (`[data-message-author-role]`, `[data-turn]`, `[data-testid^="conversation-turn-"]`, `main article`, `[data-message-id]`) with **explicit role verification only** (attributes, nested role elements, `.sr-only` `"You said:"` / `"ChatGPT said:"` labels, or explicit user/assistant bubble classes).
  - Added **Layer C** bounded `MutationObserver` wait (up to `4000ms`) for delayed rendering.
  - Added safe `collectDiagnostics()` (zero cookies, tokens, `localStorage`, or private account data) with classified reason codes: `CONVERSATION_UNAVAILABLE`, `PAGE_STILL_LOADING`, `NO_ACCESSIBLE_DATA`, `UNSUPPORTED_DOM_STRUCTURE`.
- **`browser-extension/background.js`**: Wraps `chrome.scripting.executeScript` to report `SCRIPT_INJECTION_FAILED` and forwards `reasonCode` + `diagnostics` to the popup.
- **`browser-extension/popup.html` / `popup.css` / `popup.js`**: Displays detected user/assistant counts + detection strategy on success, and renders a **Safe Page Diagnostics** box with a **Copy JSON** button on failure.

## 3. Automated Regression Results

Added [captureDetection.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/captureDetection.test.ts) testing:
- Classic `[data-message-author-role]` DOM → canonical UCR
- Alternative `conversation-turn-*` + `.sr-only` `"You said:"` / `"ChatGPT said:"` DOM
- `[data-turn="user"|"assistant"]` DOM
- `__NEXT_DATA__` structured extraction with zero DOM message containers
- `CONVERSATION_UNAVAILABLE` error classification + safe diagnostics

## 4. Next Step for Live Verification in Chrome

1. Open `chrome://extensions` → click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Reload the shared ChatGPT tab in Chrome and wait for messages to appear.
3. Click the **EXTRACTER** toolbar icon → **Capture This Conversation**.
4. If the shared page uses a brand-new layout not covered above, click **Copy JSON** under **Safe Page Diagnostics** and share that JSON so we can add exact selector support.
