# CAPTURE_TRANSFER_INTEGRATION_REPORT.md

## 1. Exact Root Cause & Broken Handoff Stage

When clicking **Capture This Conversation**, the local EXTRACTER tab opened to the default **Dashboard** screen (`screen === 'dashboard'`), with no conversation imported.

**Broken handoff stage: Stage F (EXTRACTER application listener & handshake)**

- The `window.addEventListener('message', ...)` listener and `EXTRACTER_EXTENSION_PING` handshake lived **only inside `ImportScreen.tsx`**.
- When `background.js` opened a fresh tab to `http://127.0.0.1:5173/`, `App.tsx` mounted `Dashboard`, NOT `ImportScreen`.
- Consequently, nobody on the page listened for `EXTRACTER_CAPTURE_PAYLOAD`, nobody sent `EXTRACTER_EXTENSION_PING`, and the captured payload remained stranded in `chrome.storage.local`.

## 2. Files Changed

- **[App.tsx](file:///c:/Users/mandy/Downloads/extracter/src/App.tsx):** Moved the global Chrome Extension Bridge (`PING`/`PONG`/`PAYLOAD`/`ACK`) up to the root `App` component so captures are received on **every screen**, persisted to IndexedDB with `original_archive` default, navigated directly to **Extraction Report**, and acknowledged with `{ ok: true, captureId, title, totalMessages }` + visible toast notification.
- **[ImportScreen.tsx](file:///c:/Users/mandy/Downloads/extracter/src/components/ImportScreen.tsx):** Receives `extState` and `extVersion` from `App.tsx` (removed duplicate local listener).
- **[content-extracter.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/content-extracter.js):** Delivers `pendingCapture` on load, after a `600ms` mount retry, on `EXTRACTER_EXTENSION_PING`, and on live push; clears `pendingCapture` **only** after receiving `ACK` with `ok: true`.
- **[background.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/background.js):** Tracks stage-by-stage `lastTransferStatus` (`detected`, `captured`, `stored`, `tabConnected`, `delivered`, `imported`, `error`).
- **[popup.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/popup.js):** Displays all 6 transfer stage ticks and polls briefly so the user sees final `✓ UCR import completed`.
- **[transferIntegration.test.tsx](file:///c:/Users/mandy/Downloads/extracter/src/test/transferIntegration.test.tsx):** Automated end-to-end test verifying payload delivery on the default Dashboard screen, switch to Extraction Report, visible import toast, `ACK ok:true`, duplicate replay handling, and malformed payload rejection (`ACK ok:false`).

## 3. Manual Verification Steps in Chrome

1. Go to `chrome://extensions` and click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Open `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91` and click **Capture This Conversation**.
3. The local tab (`http://127.0.0.1:5173/`) should automatically transition to **Extraction Report** with a green toast confirming the imported title and message count, and the popup will show all 6 stages checked (`✓`).
