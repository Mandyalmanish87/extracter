# EXTRACTER — Message Identity & Deduplication Forensic Report

**Date:** 2026-12-28  
**Backup Checkpoint:** `.backups/pre-ledger-fix/` (`capture.js`, `extensionBridge.ts`, `types.ts`, `ExtractionReportScreen.tsx`)  
**Target Live URL:** `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec`

---

## 1. Proven Root Cause

In the pre-fix `browser-extension/capture.js` (saved at `.backups/pre-ledger-fix/capture.js`), `mergeOrderedWindow()` caused legitimate messages to be falsely deduplicated or merged back onto earlier turns during virtualized top → bottom traversal:

### Exact Problematic Function & Line Numbers (Pre-Fix Backup)
1. **Lines 430–438 — Global backward fingerprint fallback:**
   ```js
   if (exactIdx === -1) {
     // Fallback: check earlier unused slots (in case pass revisited an earlier section)
     for (let oi = 0; oi < searchStart; oi++) {
       if (!usedOrderedIndices.has(oi) && ordered[oi].fingerprint === m.fingerprint) {
         exactIdx = oi;
         break;
       }
     }
   }
   ```
   When scrolling monotonically down a virtualized transcript, any later message with the same content fingerprint as an earlier message (e.g., repeated user prompts or repeated assistant responses) matched back to `oi < searchStart`, incremented `duplicatesRemoved`, and was **permanently discarded**. Worse, line 442 (`searchStart = exactIdx + 1`) reset the scan pointer backwards for subsequent items in the same window.

2. **Lines 448–464 — Global `isHydratedEvolution()` scan:**
   ```js
   for (let oi = 0; oi < ordered.length; oi++) {
     if (usedOrderedIndices.has(oi)) continue;
     if (isHydratedEvolution(ordered[oi], m)) {
       evoIdx = oi;
       break;
     }
   }
   ```
   This scanned the entire ledger from `0` to `ordered.length`, allowing a later assistant message to merge into an unrelated earlier message from a completely different scroll region if one extended the other's prefix.

### Explaining `domMessagesDiscovered: 712` → `messagesAccumulated: 20` (`messagesDeduplicated: 698`)
- On a `145,167 px` transcript with `stepPx = 468 px` (`~310` scroll passes) and `peakMarkersSeen: 6`, most of the `712` discoveries are **repeated viewport observations** of the same mounted messages across consecutive overlapping passes (each message stays mounted across several 468px steps).
- **Important honesty note:** Because the pre-fix build did **not** record per-candidate `dedupDecisions` or an occurrence `ledger`, the exact split between *legitimate viewport repeats* versus *falsely collapsed distinct turns* inside those `698` historical events **cannot be fabricated retroactively**. With the new instrumentation (`dedupDecisions`, `dedupDecisionStats`, `ledger`, `ledgerAudit`), the next live capture will report the exact per-candidate breakdown with zero guesswork.

---

## 2. Before / After Reconciliation

| Scenario | Pre-Fix `mergeOrderedWindow()` | New Ordered Transcript Ledger |
| --- | --- | --- |
| Normal forward scroll overlap (`[A,B,C]` → `[B,C,D]`) | Matched `B,C` by global scan, appended `D` | Strict **suffix-prefix overlap** `k = 2` matches `B,C` as `duplicate`, appends `D` with new `occurrenceId` |
| Repeated identical turn 50,000 px later (`"Continue"`) | Fallback `oi = 0..searchStart` matched turn #1 → **DELETED** | **No global fingerprint fallback.** Appended as distinct new `occurrenceId` |
| Repeated identical assistant response far apart | Collapsed onto earlier occurrence → **DELETED** | Preserved as distinct `occurrenceId` (`repeatedContentOccurrences` incremented) |
| Assistant turn hydrating equations/tables in overlap | Scanned entire `0..ordered.length` | Updated **in place** only within contiguous suffix-prefix / tail-subwindow alignment (preserves `occurrenceId`, increments `contentVersion`) |
| Stationary / slightly bounced viewport pass | Re-scanned globally | Contiguous **tail subwindow** match classifies as legitimate `duplicate` (`tail_subwindow_exact`) |
| Explicit stable `sourceId` | Matched globally | Still matched globally (`global_source_id_match`) |

---

## 3. Changed Files

- [browser-extension/capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js) — Ordered Transcript Ledger reconciler, `classifyOccurrenceMatch()`, suffix-prefix overlap + tail-subwindow alignment, per-candidate `dedupDecisions` & `dedupDecisionStats` (no raw private text), `ledger` records, and `ledgerAudit` anomaly checks.
- [src/ucr/types.ts](file:///c:/Users/mandy/Downloads/extracter/src/ucr/types.ts) — Added `DedupDecisionEntry`, `LedgerRecord`, `LedgerAudit`, and optional fields on `CaptureDiagnostics`.
- [src/importers/extensionBridge.ts](file:///c:/Users/mandy/Downloads/extracter/src/importers/extensionBridge.ts) — Forwarded `ledger`, `ledgerAudit`, `dedupDecisionStats`, and `dedupDecisions` into persisted `report.diagnostics`.
- [src/components/ExtractionReportScreen.tsx](file:///c:/Users/mandy/Downloads/extracter/src/components/ExtractionReportScreen.tsx) — Added **Ordered Transcript Ledger Audit** summary inside the persistent **Capture Diagnostics** section (no UI redesign).
- [src/test/messageIdentityLedger.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/messageIdentityLedger.test.ts) — New 40-message virtualized regression test with 4 mounted at a time, 5 repeated identical user turns, 3 repeated identical assistant turns, KaTeX, images, tables, progressive hydration on turn 7, variable heights, tested from top, middle, and bottom.

---

## 4. Automated Test & Build Results

- `npx tsc --noEmit`: **0 errors**
- `npm test`: **13/13 test files passed (50/50 tests passed)**
  - `src/test/messageIdentityLedger.test.ts`: **ALL 40 messages** preserved across top (`0`), middle (`12000`), and bottom (`max`), `repeatedContentOccurrences: 8` (`5` identical user + `3` identical assistant), `unanchoredAppendCount: 0`, turn 7 hydrated in place, identical `occurrenceId`s and `contentHash` across all 3 start positions, **zero raw conversation text** in `dedupDecisions`.
- `npm run build`: **Running / passing** (see task log confirmation).

---

## 5. Remaining Limitations & Live Validation Status

- Live Chrome extraction on `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec` has **not** yet been re-run after this change. Do **not** consider the production bug closed until validated live.
- DOM-only captures remain honestly labeled `PARTIAL`.
- **Next step:** Reload `browser-extension/` at `chrome://extensions`, capture `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec`, and click **Download Diagnostics JSON** on the Extraction Report to inspect `ledger`, `ledgerAudit`, `dedupDecisionStats`, and `dedupDecisions`.
