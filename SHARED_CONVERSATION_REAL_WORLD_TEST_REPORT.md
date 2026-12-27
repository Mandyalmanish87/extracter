# SHARED_CONVERSATION_REAL_WORLD_TEST_REPORT.md

> **Honesty Statement:** Automated tests in Vitest/jsdom verify the full validation, handshake protocol, UCR conversion, page-shell rejection, deduplication, and export pipeline. A **live manual Chrome capture** against an external `https://chatgpt.com/share/*` page has **not yet been executed in this automated session** and requires loading `browser-extension/` unpacked in Chrome.

## 1. Automated Test Coverage

- Invalid shared URLs rejected before network calls.
- HTTP `404` (deleted), HTTP `403` (restricted), timeout/abort, and CORS failures reported honestly as `failed` with Chrome Extension guidance.
- Page-shell-only HTML (`<div id="__next">`) detected and rejected honestly instead of importing empty conversations.
- Streaming/incomplete HTML (`aria-busy="true"`) flagged honestly as `partial`.
- Embedded `__NEXT_DATA__` shared conversation JSON with math, tables, code, and branches imported into canonical UCR and exported across all 4 formats (**PDF**, **DOCX**, **HTML**, **Markdown**).
- Malformed Chrome extension payloads rejected (bad domain, invalid role).
- Duplicate `captureId` rejected cleanly.

## 2. Manual Chrome Integration Checklist (For User Verification)

1. Load `browser-extension/` in `chrome://extensions` (Developer mode → Load unpacked).
2. Confirm `http://127.0.0.1:5173/` → **Import** displays **Extension Connected (v1.0.0)**.
3. Open a real public `https://chatgpt.com/share/...` conversation in Chrome and wait for all messages/equations/images to finish rendering.
4. Click the extension icon → **Capture This Conversation**.
5. Compare the resulting **Extraction Report** (total messages, user/assistant split, equations, tables, code blocks, images, missing media, warnings) directly against the open browser tab.
6. Confirm **Original Archive** is selected by default and verify PDF, DOCX (OMML), HTML, and Markdown exports.

## 3. Known Unsupported / Partial Cases

- Private/unshared ChatGPT conversations (`chatgpt.com/c/*`) are intentionally out of scope.
- External images behind authenticated or CORS-restricted CDNs are preserved as `external_only` placeholders rather than fabricated.
- If ChatGPT changes its internal DOM attributes or hydration script format, Layer B/C will report reduced completeness honestly so the extractor can be adjusted against real captured markup.
