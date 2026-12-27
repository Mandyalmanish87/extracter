# EXTRACTER — Live Capture Completeness Audit

**Date:** 2026-12-28  
**Audited Diagnostics Artifact:** `C:\Users\mandy\Downloads\extracter-diagnostics-cap_my6drpve_qmwr1p2.json`  
**Capture ID:** `cap_my6drpve_qmwr1p2`

---

## 1. Confirmed Live Capture Summary

- `status`: `partial` (`captured_partial`)
- `traversalElapsedMs`: `55,290 ms` (well inside `traversalBudgetMs: 230,200 ms`, `remainingBudgetMs: 174,910 ms`)
- `reachedBeginning`: `true` (`0`), `reachedEnd`: `true` (`144,128 === maxScrollTop`)
- `scrollAttempts`: `302`, `successfulScrollMoves`: `302` (**0 failed moves**), `expectedScrollMoves`: `308`
- `domMessagesDiscovered`: `708`, `messagesAccepted`: `708`, `messagesRejected`: `0`
- `messagesDeduplicated`: `690` (`672` `suffix_prefix_exact` + `18` `local_alignment_exact`)
- `hydrationUpdates`: `6` (`local_alignment_neighbor_anchored`, updating assistant turns cleanly in place)
- `unanchoredAppendCount`: `1`, `ambiguousSegmentCount`: `1` (both occurred at **Pass 8**)
- `messagesAccumulated`: `18` (`9` user + `9` assistant), `unexplainedLoss`: `0`

---

## 2. Task 1 — Exact Root Cause of Pass 8 (`occ_0001/0002` vs. `occ_0003/0004`)

### Evidence from the Live JSON

| Pass Range | `scrollTop` | `domIndex 0` (User) | `textLength` | `attachmentCount` | `domIndex 1` (Assistant) | `textLength` | `attachmentCount` |
| --- | --- | --- | ---: | ---: | --- | ---: | ---: |
| Pass 1–7 | `0 → 2,808` | `sha:f48fd0706910ff3b` | `453` | **`0`** | `sha:2117143c6b729958` | `19,757` | `18` |
| Pass 8–53 | `3,276 → 24,336` | `sha:95112f704e5f4786` | `453` | **`1`** | `sha:2117143c6b729958` | `19,757` | `18` |

### Verdict
**Proven Category 2 — Evolved Attachment State (NOT a genuinely repeated exchange).**
- At `scrollTop: 3,276` (just `468 px` into the same `24,336 px` turn pair), the user message's lazy-loaded attachment finished rendering (`attachmentCount: 0 → 1`, `textLength` identical at `453`).
- The neighboring assistant message remained **byte-for-byte identical** (`sha:2117143c6b729958`, `19,757` chars, `18` attachments).
- **Why Bounded Local Sequence Alignment missed it:** In Pass 8, only **2 messages** were mounted (`overlapLen === 2`), so `exactMatches` could be at most `1`. The old threshold required `exactMatches >= 2`, which was mathematically impossible for a 2-message window where 1 message hydrated its attachment.
- **Actual real conversation count in this capture:** **16 turns (8 user + 8 assistant)**, not 18.
  - All other repeated user turns (`occ_0005`, `occ_0007`, `occ_0013` — 9-char `sha:45cd40658e12b4ed`; and `occ_0009`, `occ_0011`, `occ_0015` — 4-char `sha:8c971d7712369abe`) are **genuinely repeated short prompts** paired with distinct long assistant responses (`19,290`, `19,663`, `20,058`, `15,235`, `15,753`, `655` chars), and all 6 were preserved cleanly with **5 in-place assistant hydration updates** (`contentVersion: 2` or `3`).

### Surgical Fix Applied (`browser-extension/capture.js`)
Added `isSingleAttachmentHydrationPair` to Step 2.5 — **no reconciler rewrite**:
- Fires **only** when `overlapLen === 2`, `exactMatches === 1`, `diffCount === 1`, `roleMatchCount === 2`, and the changed slot has **identical non-zero `textLength`** and **strictly greater `attachmentCount`** (`caAtt > exAtt`).
- Never merges genuinely repeated user/assistant exchanges with identical attachment counts.

---

## 3. Task 2 — Scroll Accounting Verification (`302` vs. `308` Expected Moves)

- **Zero failed scroll moves:** `scrollAttempts: 302`, `successfulScrollMoves: 302` (`failedMoves = 0`).
- **Dynamic `scrollHeight` expansion observed cleanly:**
  - Pass 1 (`scrollTop: 0`): `47,210 px`
  - Pass 47 (`scrollTop: 21,528`): `69,504 px` (`+22,294`)
  - Pass 95 (`scrollTop: 43,992`): `95,009 px` (`+25,505`)
  - Pass 143 (`scrollTop: 69,586`): `123,016 px` (`+28,007`)
  - Pass 203 (`scrollTop: 97,666`): `145,167 px` (`+22,151`)
- **Why `302` instead of `308`:** Between Passes 131 and 141, Chrome scroll anchoring / layout adjustments nudged `scrollTop` forward by `+3,130 px` extra (`+205`, `+304`, `+1`, `+2,101`, `+379`, `+129`, `+11`), which equals `~6.69` fewer `468 px` steps (`308 - 6 = 302`).
- **Did this skip any messages?** **No.** Passes 131–141 occurred entirely inside the single `occ_0007`/`occ_0008` pair, which remained continuously mounted from `scrollTop: 43,992` to `72,394` (`seenCount: 55`).
- **End-boundary confirmation:** Pass 302 hit `143,998`, Pass 303 clamped to `144,128 === maxScrollTop`, followed by **3 stationary bottom confirmation passes** (`304`, `305`, `306`) with `newCount: 0` and `updatedCount: 0`.

---

## 4. Task 3 — Completeness & Safety Audit

- **DOM-only captures stay `captured_partial`:** Verified in both `browser-extension/capture.js` and `src/importers/extensionBridge.ts` (`DOM_COMPLETENESS_UNVERIFIED` warning).
- `unexplainedLoss: 0` measures downstream pipeline preservation (`sent → normalized → persisted → displayed`), **not** authoritative server completeness.
- Ambiguous and unanchored segments remain visible in `ledgerAudit.anomalies`, `ledgerAudit.ambiguousSegmentCount`, `ledgerAudit.unanchoredAppendCount`, and the Extraction Report UI.

---

## 5. Task 4 — Regression Tests & Remaining Unknowns

Added [liveCaptureAudit.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/liveCaptureAudit.test.ts):
1. Reproduces exact Pass 8 (`overlapLen === 2`, user `attachmentCount: 0 → 1`, identical `textLength`, identical assistant neighbor) → **2 messages (not 4)**, `hydrationUpdates: 1`, `unanchoredAppendCount: 0`, `ambiguousSegmentCount: 0`, `contentVersion: 2`, honest `partial` status + `DOM_COMPLETENESS_UNVERIFIED`.
2. Confirms genuinely repeated user messages with identical text and identical attachment counts are **not** merged (`4` messages, `repeatedContentOccurrences: 2`).

### Confirmed Behavior vs. Remaining Unknowns
- **Confirmed:** Traversal completed cleanly in `55.3s` with `0` failed moves; Pass 8 was proven to be a `0 → 1` attachment hydration on the first user message; the 6-move delta (`302` vs `308`) was proven to be harmless scroll anchoring inside `occ_0008`; all 6 repeated short prompts and 5 assistant hydration updates worked properly.
- **Remaining unknown:** Without authoritative structured server message counts from ChatGPT's backend, source completeness cannot be mathematically guaranteed beyond the rendered DOM.
