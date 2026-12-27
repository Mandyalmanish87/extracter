# CAPTURE_REGRESSION_FORENSIC_REPORT.md

## 1. Exact Regression Line Found

**File:** `browser-extension/capture.js`, lines **620–635** (previous version)

```js
const postScrollSnap = snapshotCurrentDom(transcriptRoot);
const postSourceIds = new Set(postScrollSnap.messages.map((m) => m.sourceId).filter(Boolean));
let anySourceIdUnmounted = false;
for (const sid of seenSourceIds) {
  if (!postSourceIds.has(sid)) {
    anySourceIdUnmounted = true;
    break;
  }
}
const isVirtualized = anySourceIdUnmounted || postScrollSnap.messages.length < peakMarkersSeen;
if (!isVirtualized && postScrollSnap.messages.length > 0) {
  orderedMessages.length = 0; // <--- EXACT REGRESSION: WIPED OUT ALL 35+ ACCUMULATED MESSAGES!
  seenFingerprints.clear();
  for (const m of postScrollSnap.messages) { ... }
}
```

## 2. Why It Collapsed 35+ Messages Down to Exactly 6

1. Real ChatGPT shared pages using `accessible-role-boundaries` expose **no `data-message-id` attributes**, so `m.sourceId` is `null` for every message.
2. Therefore `seenSourceIds` was **always empty (`Set(0)`)**, making `anySourceIdUnmounted === false` permanently.
3. Because the virtualized DOM keeps **`~6` turns mounted** at any scroll position, at the end of scrolling `postScrollSnap.messages.length` (`6`) === `peakMarkersSeen` (`6`), making `isVirtualized === false`.
4. Line 631 then executed **`orderedMessages.length = 0`**, discarding every single accumulated turn from passes `1..N` and leaving only the **6 turns currently mounted at the bottom**!

## 3. Fix Implemented (`browser-extension/capture.js`)

1. **Removed `orderedMessages.length = 0` completely.** Accumulation is now strictly **monotonic** — `orderedMessages` can **never** shrink during capture.
2. **In-Place Hydrated Evolution Merge (`isHydratedEvolution`):**
   - Prevents evolving-assistant-turn hash-churn duplication *without* deleting accumulated messages.
   - When a newly scanned turn has the same `role` and its normalized text is a strict prefix/superset of an existing turn, it **updates that turn in place** with the richer hydrated HTML/media instead of appending a duplicate.
3. **Per-Pass Reconciliation Log:**
   - Every pass records `{ pass, scrollTop, scrollHeight, mountedCount, newCount, updatedCount, duplicatesSkipped, accumulatedTotal }`.
4. **Honest `PARTIAL` Status Preserved:**
   - DOM-only captures without complete structured server metadata remain `status: 'partial'` end-to-end.

## 4. Regression Tests Verified

- **`src/test/captureDivergence.test.ts`:**
  - **40-message virtualized transcript** with only **6 mounted at once** and **ZERO `data-message-id` attributes**, starting from the middle (`scrollTop = 12000`) → captures **all 40/40 messages** in exact chronological order (`1..40`), `accumulatedTotal` monotonically non-decreasing across every scroll pass, `status: 'partial'`.
  - **Evolving assistant turn** hydrating an extra KaTeX equation and image mid-scroll → updates in place (`1` user + `1` assistant, zero duplicates).

## 5. Live Re-Test Instructions

1. Go to `chrome://extensions` and click **Reload (↻)** on **EXTRACTER — Shared ChatGPT Capture**.
2. Open `https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec` and click **Capture This Conversation**.
3. Verify the full accumulated conversation count (35+ turns) is preserved in exact chronological order and inspect `scrollPassLogs` in Safe Page Diagnostics.
