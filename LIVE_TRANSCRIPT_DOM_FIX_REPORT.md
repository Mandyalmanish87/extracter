# LIVE_TRANSCRIPT_DOM_FIX_REPORT.md

## 1. Live Diagnostic Evidence Used

From `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91`:

- `documentReadyState`: `complete`
- `hasMainElement`: `true`
- `hasReactRouterStream`: `true`
- Transcript root: `div.thread-scroll-container[aria-label="Conversation"][data-transcript-hidden="false"]`
- `transcript textLength`: `19232`
- `katexNodes`: `148`
- `streamingIndicators`: `[]`
- `sampleRoleHeadings`: `["You said:You", "ChatGPT said:ChatGPT"]`
- All 7 legacy selectors (`data-message-author-role`, `data-message-id`, `data-testid^="conversation-turn-"`, `data-turn`, `main article`, `[role="article"]`, `.markdown.prose`) returned **`0`**.

## 2. Exact Fix Implemented (`browser-extension/capture.js`)

1. **Transcript Root Lookup:** Explicitly targets `div.thread-scroll-container[aria-label="Conversation"][data-transcript-hidden="false"]` instead of treating it as a single message.
2. **Accessible Role Marker Normalization:** Recognizes `"You said:You"`, `"You said: You"`, `"You said:"`, `"ChatGPT said:ChatGPT"`, `"ChatGPT said: ChatGPT"`, `"ChatGPT said:"`, and `"Assistant said:"` — deduplicating nested headings/`.sr-only` pairs.
3. **Exact Single-Message Boundary Isolation:** For each role marker, walks upward to the **highest ancestor strictly inside the transcript root that contains exactly ONE role marker**. This mathematically guarantees:
   - The full 19,232-char transcript root is **never** captured as one giant message.
   - Consecutive user and assistant messages stay separate and in exact DOM order.
   - No arbitrary text heuristics or alternating-position guessing.
4. **KaTeX Preservation Without Duplication:** Replaces `.katex-display` / `.katex` nodes with their original `annotation[encoding="application/x-tex"]` wrapped in `$$...$$` / `$...$`, removing the role-marker heading from the cloned body.
5. **Diagnostics Added:** `transcriptRootFound`, `transcriptRootTextLength`, `accessibleRoleMarkerCount`, `accessibleRoleMarkers`, `messageBoundaryCandidates`, `acceptedMessageBoundaries`, `rejectedMessageBoundaries`, and `katexNodes`.

## 3. Verification

- Reload the unpacked extension at `chrome://extensions` (`EXTRACTER — Shared ChatGPT Capture`).
- Open `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91` and click **Capture This Conversation**.
- Confirm popup displays real `User` & `Assistant` counts and `Strategy: accessible-role-boundaries`, and verify the imported UCR preserves the conversation & KaTeX equations.
