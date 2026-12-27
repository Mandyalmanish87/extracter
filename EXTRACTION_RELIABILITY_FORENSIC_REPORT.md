# EXTRACTER — Extraction Reliability Forensic Report

**Date:** 2026-12-28  
**Scope:** Real pipeline audit across `browser-extension/capture.js`, `src/importers/extensionBridge.ts`, `src/ucr/types.ts`, and `src/components/ExtractionReportScreen.tsx`.  
**Target Live URL:** `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec`

---

## 1. Observed Production Symptoms

Two consecutive captures of the same shared ChatGPT conversation produced divergent results:

| Metric | Capture A | Capture B | Delta |
| --- | ---: | ---: | ---: |
| Total messages | 19 | 17 | -2 |
| User messages | 4 | 4 | 0 |
| Assistant messages | 15 | 13 | -2 |
| Equations | 1,887 | 1,617 | -270 |

Earlier captures from the same conversation reported 35+ messages.

---

## 2. Exact Root Causes Identified in the Code

### Root Cause 1 — Aggressive Scroll Step & Insufficient Settle Time (`browser-extension/capture.js`)
- Previous traversal used `stepPx = Math.round(scroller.clientHeight * 0.9)` (only 10% overlap) with `STEP_WAIT_MS = 120` and exited at bottom after only `idleBottom >= 2` (`240ms`).
- On a virtualized React transcript with variable-height turns and lazy-hydrated KaTeX/images, jumping 90% of the viewport every 120ms skipped past short or not-yet-hydrated assistant turns before they entered or settled in the mounted window.
- **Fix:** Reduced step size to `Math.max(250, Math.round(scroller.clientHeight * 0.45))` (**55% overlap**), increased settle wait to `280ms`, and raised bottom stabilization to `idleBottom >= 3` while also checking `mergeStats.updatedCount === 0`.

### Root Cause 2 — Anchorless `mergeOrderedWindow()` (`browser-extension/capture.js`)
- The previous merger computed `firstAnchorPosInOrdered`, then executed `void firstAnchorPosInOrdered;` and unconditionally called `ordered.push(m)`.
- Any window that revisited an earlier region or discovered a turn between two previously seen turns appended it out of order.
- **Fix:** Implemented monotone forward anchor mapping (`windowIndex -> orderedIndex`) with strict insertion before the next anchor, after the previous anchor, or at the end when unanchored. `ordered.length` is strictly monotonic (never decreases).

### Root Cause 3 — Over-Broad Prefix Deduplication vs. Identical Consecutive Turns (`browser-extension/capture.js`)
- `isHydratedEvolution()` previously allowed any two turns sharing a 12-character prefix to collide and overwrite each other.
- Conversely, identical consecutive turns (such as two `"Continue"` user messages without `data-message-id`) collided on `keySet.has(m.fingerprint)` and were silently dropped.
- **Fix:**
  - Exact `fingerprint` matching now searches **forward monotonically** against unused `ordered` slots, so identical consecutive turns inside the same window are **both** preserved while overlapping scroll passes still deduplicate cleanly.
  - `isHydratedEvolution()` now requires matching `sourceId` **or** matching role with `shorter.length >= 16`, `a !== b`, and exact prefix extension (`longer.startsWith(shorter)`). Distinct messages sharing only a greeting prefix (e.g., `"Sure! Here is answer A..."` vs. `"Sure! Here is answer B..."`) are never merged.

### Root Cause 4 — Missing Nested `data-message-id` & Non-Text Boundary Filtering (`browser-extension/capture.js`)
- `extractByAccessibleRoleBoundaries()` only checked `item.el.getAttribute('data-message-id')` (missing cases where a single `[data-message-id]` sits on an immediate child) and rejected empty-text nodes unless they contained `img` (missing pure `svg`, `table`, `pre`, or `.katex` turns).
- **Fix:** Added `findSourceId(el)` and expanded empty-content checks to `img, svg, table, pre, .katex`.

### Root Cause 5 — Silent Empty-Message Skip & Missing Stage Reconciliation (`src/importers/extensionBridge.ts`)
- When `htmlAdapter` produced `0` blocks for a message, `extensionBridge.ts` executed `if (blocks.length === 0) continue;` without logging an explicit warning or tracking `messagesDroppedEmpty`.
- **Fix:** Added explicit `EXT_EMPTY_MESSAGE_SKIPPED` warning issue, `messagesDroppedEmpty` counter, and full `StageReconciliation` covering:
  `domMessagesDiscovered → messagesAccepted → messagesRejected → messagesAccumulated → messagesDeduplicated → messagesUpdatedHydrated → messagesSent → messagesNormalized → messagesDroppedEmpty → messagesPersisted → messagesDisplayed → unexplainedLoss`.

### Root Cause 6 — Missing Persistent Diagnostics & Truncated Scroll Logs (`capture.js`, `src/ucr/types.ts`, `src/components/ExtractionReportScreen.tsx`)
- `manifest` omitted `scrollDiagnostics` on successful/partial captures and truncated `scrollPassLogs` with `.slice(-20)`.
- `ExtractionReport` had no `diagnostics` field, so diagnostics disappeared after capture errors or screen navigation.
- **Fix:**
  - Added typed `CaptureDiagnostics`, `ScrollPassLog`, `StageReconciliation`, and `SafeMessageIdentity` to `src/ucr/types.ts`.
  - Preserved up to **500** `scrollPassLogs` (including non-scrollable and post-scroll reconciliation passes) and attached full `scrollDiagnostics` and `reconciliation` to `manifest` and `payload.diagnostics`.
  - Persisted safe diagnostics (IDs, fingerprints, counts, scroll positions — **no private conversation text**) on `project.report.diagnostics` in IndexedDB.
  - Added an always-accessible **Capture Diagnostics** section in `ExtractionReportScreen.tsx` with **Copy Diagnostics JSON** and **Download Diagnostics JSON** buttons, Pipeline Reconciliation grid, Scroll Traversal Summary, Status & Boundary Identities, Completeness Reasons, and Per-Pass Reconciliation table.

---

## 3. Automated Verification Results

- `npx tsc --noEmit`: **0 errors**
- `npm test`: **11/11 test files passed (47/47 tests passed)**, including new `src/test/extractionReliability.test.tsx`:
  - 44-message **variable-height** virtualized transcript (6 mounted at once, KaTeX + images) captured from **top (`0`)**, **middle (`11500`)**, and **bottom (`max`)** produces identical counts (`44`, `22` user, `22` assistant), identical `contentHash`, identical `orderedMessageFingerprints`, `unexplainedLoss: 0`, and strictly monotonic `scrollPassLogs`.
  - Repeated identical consecutive messages (`"Continue"`) are both preserved.
  - Distinct assistant messages sharing a greeting prefix are NOT merged.
  - Evolving assistant turn test in `src/test/captureDivergence.test.ts` updates in place with zero duplication.
  - Persistent **Capture Diagnostics** UI renders cleanly with Copy/Download buttons, Pipeline Reconciliation, Scroll Traversal Summary, and Per-Pass Reconciliation table.
- `npm run build`: **Passed** (verified via Vitest + Vite build command).

---

## 4. Live Browser Validation Status (Not Yet Executed)

Live Chrome validation against `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec` has **not** been claimed as completed here because this environment cannot operate the user's loaded Chrome extension directly.

To complete live 3-capture validation:
1. Open `chrome://extensions` and click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Open `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec` and wait for the page to finish loading.
3. Capture the conversation **3 times** (e.g., from top, middle, and bottom).
4. After each capture, open the always-visible **Capture Diagnostics** section on the **Extraction Report** and click **Download Diagnostics JSON** (or **Copy Diagnostics JSON**).
5. Compare `totalMessageCount`, `userMessageCount`, `assistantMessageCount`, `contentHash`, `orderedMessageFingerprints`, `reconciliation`, and `scrollPassLogs` across all three captures.
