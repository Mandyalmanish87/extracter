# SIX_MESSAGE_CAPTURE_ROOT_CAUSE_REPORT.md

## 1. Confirmed Bug Found: Downstream `PARTIAL` → `COMPLETE` Overwrite

Although `capture.js` honestly emitted `status: 'partial'` for DOM-only captures without server metadata, **`src/importers/extensionBridge.ts`** previously passed:

```ts
forceStatus:
  messages.length === 0
    ? 'failed'
    : manifestMismatch || payload.completeness?.incompleteDetected
      ? 'partial'
      : undefined
```

Because `forceStatus` was `undefined`, `buildExtractionReport()` **silently overwrote `PARTIAL` with `COMPLETE`**, presenting an unverified DOM-only capture as a complete Original Archive!

## 2. Fixes Implemented

1. **Locked `PARTIAL` Status in [extensionBridge.ts](file:///c:/Users/mandy/Downloads/extracter/src/importers/extensionBridge.ts):**
   - Any DOM-only capture (`payload.captureLayer === 'rendered_dom'`, `!payload.embeddedConversation`, `payload.completeness?.status === 'partial'`, or `payload.manifest?.status === 'partial'`) is **always** forced to `status: 'partial'`.
   - Adds an explicit `DOM_COMPLETENESS_UNVERIFIED` warning issue explaining that total source message count cannot be independently verified without structured server metadata.
2. **Independent Completeness Audit Fields in [capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js):**
   - Records `sourceRoleMarkerCount`, `acceptedMessageBoundaryCount`, `rejectedBoundaryCount`, `messagesAccumulatedAcrossPasses`, `hasAuthoritativeSourceCount`, `peakMarkersSeen`, `scrollPassLogs`, and `perMessageManifest`.

## 3. Why `6` Messages (`3` user + `3` assistant, `148` equations, `2` tables, `10` diagrams, `4` images, `7` links) Was Repeatably Captured

- Notice that the exact `148` KaTeX nodes match our very first live diagnostic (`katexNodes: 148`) across the entire transcript root!
- **All three runs now produce identical hashes and counts**, proving repeatability is fixed.
- However, because no structured server message list (`__NEXT_DATA__` mapping) is exposed on that React Router streaming shared page, `hasAuthoritativeSourceCount` is **`false`**. Therefore EXTRACTER now **honestly labels the capture `PARTIAL`** rather than falsely claiming `COMPLETE`.

## 4. Next Step for Live Verification

Reload `browser-extension/` in `chrome://extensions`, re-capture the shared conversation, and confirm:
1. Extraction Report displays **`PARTIAL`** (never **`COMPLETE`**) with the **`DOM_COMPLETENESS_UNVERIFIED`** warning.
2. Inspect `sourceRoleMarkerCount`, `acceptedMessageBoundaryCount`, and `rejectedBoundaryCount` in Safe Page Diagnostics to verify every real turn on the page.
