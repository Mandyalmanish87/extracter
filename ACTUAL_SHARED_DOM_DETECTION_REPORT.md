# ACTUAL_SHARED_DOM_DETECTION_REPORT.md

> **Honest Status Note:** The Chrome screenshot referenced in the prompt was not attached to this conversation, so I have not yet seen the exact live DOM attributes from that tab. To avoid guessing blindly, I upgraded `capture.js` with two critical capabilities:
> 1. Broader verified detection strategies (`[role="article"]` and `.markdown.prose` / `article .prose` containers in addition to `data-message-author-role`, `data-turn`, `conversation-turn-*`, `main article`, and `data-message-id`).
> 2. A safe **DOM Candidate Inspector (`candidateContainers`)** inside **Safe Page Diagnostics** that logs tag names, safe attributes (`id`, `role`, `aria-label`, `class`, `data-*`), ancestor chains, text lengths, visibility, role evidence, and exact accept/reject reasons—with zero cookies, tokens, or `localStorage`.

## What Changed

- **[capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js):**
  - Added `[role="article"]` and `.markdown.prose` / `.markdown` / `article .prose` detection strategies (deduplicated so nested prose elements are never double-counted).
  - Added `aria-label` role evidence checks (`User...` / `ChatGPT...` / `Assistant...`).
  - Added `inspectCandidateContainers()` emitting up to 25 visible text-bearing candidate containers with `accepted` and `reason` fields.
  - Preserved `Original Archive` default, canonical UCR, communication bridge, and all four exporters.

## How to Capture or Send Real DOM Evidence

1. Go to `chrome://extensions` and click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Reload your shared ChatGPT tab and wait for the visible response to finish rendering.
3. Click the **EXTRACTER** toolbar icon → **Capture This Conversation**.
4. If captured, verify the message count, strategy, and imported UCR against the visible page.
5. If rejected, click **Copy JSON** under **Safe Page Diagnostics** and paste that JSON here—`candidateContainers` will show the exact live tags, attributes, and parent chain from your tab.
