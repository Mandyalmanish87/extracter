# EXTRACTER — Phase 2: Virtualized Window Reconciliation Report

**Date:** 2026-12-28  
**Target:** `browser-extension/capture.js` (`mergeOrderedWindow`), `src/ucr/types.ts`, `src/test/virtualizedWindowReconciliation.test.ts`

---

## 1. Proven Root Cause

The latest real Chrome diagnostics reported:
- `1,320` DOM discoveries
- `1,252` exact suffix-prefix duplicate decisions
- `74` ledger entries
- `70` `unanchored_new` decisions
- `12` unanchored append events
- `67` repeated-content occurrences
- `0` hydration updates

### Exact Mechanism of Failure
In the previous Ordered Transcript Ledger (`browser-extension/capture.js`):
1. Step 1 (exact suffix-prefix overlap) required **100%** of positions `j = 0 .. k - 1` to pass `classifyOccurrenceMatch()`.
2. Step 2 (contiguous tail subwindow) also required **100%** of positions `j = 0 .. W - 1` to pass `classifyOccurrenceMatch()`.
3. When **even a single message** mutated in a non-prefix way (e.g., an image/table/KaTeX annotation finished rendering or a DOM wrapper changed), **both** Step 1 and Step 2 aborted with `allMatch = false` — discarding all matching neighboring messages and falling through to Step 3 (`unanchored_new`), which **appended the entire window again as brand-new duplicate occurrences**.

### Specific Diagnostic Examples Explained
- **Pass 1 vs. Pass 7 (scroll position `2,808`):** 3 of 4 messages matched the existing window, and 1 boundary message changed in a non-prefix way. `allMatch = false` broke the exact check and appended all 4 messages again as `unanchored_new`.
- **Pass 47 vs. Pass 48:** 5 of 6 messages matched, and 1 middle assistant message changed fingerprint and text length. `allMatch = false` broke both exact checks and appended all 6 messages again as `unanchored_new`, explaining `0` hydration updates and inflating `repeatedContentOccurrences` to `67`.

---

## 2. Exact Production Changes

### `browser-extension/capture.js` — Step 2.5: Bounded Local Sequence Alignment
Added strictly **bounded local sequence alignment** (zero global fuzzy matching) inside `mergeOrderedWindow()`:
- Searches **only** the recent overlap tail `ordered[tailStart .. L - 1]` (`maxTailSearch = Math.max(windowMsgs.length * 3, 24)`).
- Aligns `ordered[s + j]` against `windowMsgs[j]` requiring:
  - Identical role sequence across the overlapping slice (`roleMatchCount === overlapLen`).
  - Strong neighboring anchor: `exactMatches >= 2` **and** `(diffCount <= 1 || (exactMatches + hydrationMatches) / overlapLen >= 0.66)`.
- Matched exact items are logged as `duplicate` (`local_alignment_exact`).
- A changed message supported by matching neighbors (`kind === 'neighbor_anchored'`) is updated **in place** inside `applyMatch()` at its existing ledger index (same `occurrenceId`, incremented `contentVersion`), logged as `hydration_update` (`local_alignment_neighbor_anchored`).
- Any trailing messages extending past `ordered.length` are appended cleanly as new occurrences (`after_local_alignment_at_${s}`).
- Ambiguous single-match tail overlaps that fail the strong anchor threshold are tagged `ambiguous_unanchored`, incremented in `ledgerAudit.ambiguousSegmentCount`, and surfaced in `ledgerAudit.anomalies`.

### `src/ucr/types.ts`
- Added `'local_alignment_exact'`, `'local_alignment_hydration'`, `'local_alignment_neighbor_anchored'`, and `'ambiguous_unanchored'` to `DedupDecisionEntry['matchMethod']`.
- Added optional `ambiguousSegmentCount?: number` to `LedgerAudit`.

---

## 3. Before / After Ledger Behavior

| Case | Before (Exact-Only Checks) | After (Bounded Local Sequence Alignment) |
| --- | --- | --- |
| Pass 1 vs. Pass 7 (3/4 exact + 1 changed boundary) | Appended all 4 → **8 entries** (`unanchored_new`) | Matches at `s = 0`, updates #4 in place → **4 entries**, `hydrationUpdates: 1`, `unanchoredAppendCount: 0` |
| Pass 47 vs. Pass 48 (5/6 exact + 1 middle hydrated) | Appended all 6 → **12 entries** (`unanchored_new`) | Matches at `s`, updates #4 in place (`contentVersion: 2`) → **6 entries**, `hydrationUpdates: 1`, `unanchoredAppendCount: 0` |
| Long single assistant response across multiple viewports | Kept at 2 entries | Kept at 2 entries (`unanchoredAppendCount: 0`) |
| Genuinely separate repeated identical user/assistant turns | Preserved | Still preserved as distinct `occurrenceId`s |
| Large scroll jump with zero overlap | Appended as `unanchored_new` | Appended as `unanchored_new` and flagged in `ledgerAudit.anomalies` |
| Ambiguous single-match tail overlap | Silently treated as `unanchored_new` | Flagged `ambiguous_unanchored` & counted in `ambiguousSegmentCount` |

---

## 4. Regression Test Results

New suite: [virtualizedWindowReconciliation.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/virtualizedWindowReconciliation.test.ts) (runs against actual production `browser-extension/capture.js`):
- Pass 1 vs. Pass 7 (3/4 matching + 1 changed boundary message) → **4 entries, 1 hydration update, 0 unanchored appends**
- Pass 47 vs. Pass 48 (5/6 matching + 1 middle hydrated message) → **6 entries, 1 hydration update (`contentVersion: 2`), `local_alignment_neighbor_anchored`, 0 unanchored appends**
- Scrolling inside a single extremely long assistant response → **2 entries, 0 unanchored appends**
- Partially overlapping shifted window → **6 entries, 0 unanchored appends**
- Genuinely separate repeated identical user and assistant turns → **6 entries, `repeatedContentOccurrences: 4`**
- Missing overlap after large jump → **4 entries, `unanchoredAppendCount: 1`, anomaly reported**

---

## 5. Remaining Limitations & Validation Status

- Live Chrome extraction has **not** yet been re-run against the shared ChatGPT conversation after this change. Do **not** claim live resolution based solely on automated tests.
- DOM-only captures remain honestly labeled `PARTIAL`.
- Existing extension bridge, IndexedDB persistence, report editing, Undo/Redo, and exporters were left untouched.
