# EXTRACTER — Phase 4: Bounded Middle-Insertion Reconciliation Report

**Date:** 2026-12-28  
**Scope:** Targeted `WeakMap` DOM node tokens, unbounded `suspiciousDecisions`, bounded middle-insertion matching (Step 2.6 in `mergeOrderedWindow()`), and production-backed regression tests. Zero changes to scroll traversal, scroll timing, readiness detection, suffix-prefix matching, hydration matching, media preservation, or UCR content schema.

---

## 1. Exact Algorithm Implemented

### A. GC-Safe `WeakMap` DOM Node Tokens (`browser-extension/capture.js`)
- `getDomNodeToken(el)` assigns monotonic runtime tokens (`node_1`, `node_2`, …) via a `WeakMap` — never serializes DOM nodes and never blocks garbage collection.
- Recorded on every extracted message (`msg.domNodeToken`), `ledgerRecords`, and `dedupDecisions`/`suspiciousDecisions`.

### B. Unbounded `suspiciousDecisions` (`browser-extension/capture.js`)
- Kept separate from the 500-entry `dedupDecisions` sample so all transitions beyond Pass 119 remain fully auditable.
- Captures every `new`, `hydration_update`, `middle_insert_head_exact`, `middle_insert_new`, `middle_insert_pinned_tail_exact`, `unanchored_new`, and `ambiguous_unanchored` entry.

### C. Bounded Middle-Insertion Matcher (Step 2.6 inside `mergeOrderedWindow()`)
Strictly handles the pinned trailing-pair pattern observed in `cap_my6efiw9_q9hvjxi`:
```
Previous ledger tail: [..., U_PREV, A_PREV,              U_PIN, A_PIN]
New mounted window:   [     U_PREV, A_PREV, U_NEW, A_NEW, U_PIN, A_PIN]
Result:               [..., U_PREV, A_PREV, U_NEW, A_NEW, U_PIN, A_PIN]
```
Requires **all** of:
- `L >= 4` and `W >= 5`.
- Exact role + fingerprint match on **both** trailing pinned items (`ordered[L-2..L-1]` vs. `windowMsgs[W-2..W-1]`).
- Matching runtime `domNodeToken` on both trailing items whenever tokens are available (fails closed if identical text sits on different DOM nodes!).
- At least `2` exact ordered head-anchor matches in `ordered[hs .. L-3]`.
- Contiguous middle segment `windowMsgs[headLen .. W-3]` (length `>= 1`).
- Splices middle items strictly **before** the pinned trailing pair, assigns unique `occurrenceId`s, re-indexes shifted ledger records, and updates the pinned trailing pair's `lastSeenScrollTop` / `seenCount` in place.

---

## 2. Files Changed

- [browser-extension/capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js)
- [src/ucr/types.ts](file:///c:/Users/mandy/Downloads/extracter/src/ucr/types.ts) (diagnostic fields only: `domNodeToken`, `middleInsertionCount`, `suspiciousDecisionCount`, `suspiciousDecisions`, middle-insert `matchMethod` literals)
- [src/importers/extensionBridge.ts](file:///c:/Users/mandy/Downloads/extracter/src/importers/extensionBridge.ts) (forwards `suspiciousDecisions`)
- [src/components/ExtractionReportScreen.tsx](file:///c:/Users/mandy/Downloads/extracter/src/components/ExtractionReportScreen.tsx) (exports `suspiciousDecisions` in Diagnostics JSON)
- [src/test/middleInsertion.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/middleInsertion.test.ts) (new production-backed regression tests)

---

## 3. Automated Verification Results

- `npx tsc --noEmit`: **0 errors**
- `npm test`: **17/17 test files passed (63/63 tests passed)**
  - `src/test/middleInsertion.test.ts`:
    - Exact 6-transition pinned trailing-pair replay (including final 8-mounted window): **`18` unique messages** (`9` user + `9` assistant) instead of `42`, `middleInsertionCount: 6`, `unanchoredAppendCount: 0`, `ambiguousSegmentCount: 0`, `suspiciousDecisions` populated, all `occurrenceId`s unique, ledger indices contiguous `0..17`.
    - Identical trailing content on **different DOM nodes**: fails closed (`middleInsertionCount: 0`, `10` distinct entries preserved).
- `npm run build`: **Succeeded in 8.92s** (exit code `0`)

---

## 4. Live Chrome Verification Status

Fresh live Chrome captures of:
- **A:** `https://chatgpt.com/share/6b318bd2-65f0-83ee-ab94-ed31f5c1654c` (previously `42` entries / `6` unanchored / `6` ambiguous)
- **B:** `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec` (earlier `16`-message regression baseline)

have **not** yet been executed from this environment. Reload `browser-extension/` at `chrome://extensions`, capture both links, and verify the ordered transcripts and diagnostics JSON directly against the rendered pages.
