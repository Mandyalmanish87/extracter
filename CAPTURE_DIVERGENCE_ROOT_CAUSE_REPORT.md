# CAPTURE_DIVERGENCE_ROOT_CAUSE_REPORT.md

## 1. Exact Root Cause & First Divergence Stage

Comparing the two real-browser reports:
- **Report A:** `18` messages (`4` user, `14` assistant), `1,833` equations, `35` tables, `118` diagrams, `112` images, `132` links
- **Report B:** `12` messages (`4` user, `8` assistant), `851` equations, `17` tables, `73` diagrams, `68` images, `81` links

**Notice the signature:**
- User messages are **identical** (`4 === 4`) because short user prompts do not lazily hydrate.
- Assistant messages jumped `8 → 14`, while equations (`851 → 1,833 ≈ 2.15×`), tables (`17 → 35 ≈ 2.06×`), images (`68 → 112 ≈ 1.65×`), and links (`81 → 132 ≈ 1.63×`) nearly **doubled**.

**First divergence stage:** **`mergeOrderedWindow()` in `browser-extension/capture.js`** during scroll traversal.
- Because `computeMessageFingerprint()` hashed the **entire** mutable body (`role + fullText + sorted media URLs`), whenever a long assistant turn lazily hydrated an extra KaTeX equation, image, or table **between scroll pass `N` and scroll pass `N+1`**, its hash changed from `H1` → `H2`.
- `seenFingerprints` treated `H1` and `H2` as **two completely distinct assistant messages** and kept **BOTH** copies—inflating assistant counts, equations, tables, images, and links!

## 2. Was It a Stale-State Report Bug?

No. `ExtractionReportScreen` calculates strictly from `project.report` generated during `importExtensionPayload()`. The duplication occurred upstream inside `capture.js` *before* the payload reached `extensionBridge.ts`.

## 3. Exact Fix Implemented

1. **Authoritative Post-Scroll Snapshot (`browser-extension/capture.js`):**
   - After traversing from top → bottom, compares `postScrollSnap.messages.length` against `peakMarkersSeen`.
   - On non-virtualized transcripts where all turns remain mounted in the DOM (standard ChatGPT shared pages), **replaces** the accumulated scroll-window buffer with **one single authoritative post-scroll DOM snapshot**.
   - Every assistant turn appears **exactly once** with its final hydrated equations, tables, diagrams, and images—zero `H1`/`H2` hash-churn duplication!
   - `mergeOrderedWindow()` is used **only** if genuine DOM virtualization unmounted older turns (`postScrollSnap.messages.length < peakMarkersSeen`).
2. **Per-Message Manifest & Scroll Pass Trace (`browser-extension/capture.js`):**
   - Adds `perMessageManifest` (`index`, `id`, `role`, `textLength`, `attachmentCount`, `fingerprint`), `peakMarkersSeen`, and `scrollPassLogs` to every capture manifest.
3. **Manifest Count Reconciliation (`src/importers/extensionBridge.ts`):**
   - Verifies `messages.length === payload.messages.length` and emits `MANIFEST_COUNT_MISMATCH` (`status: 'partial'`) if any message is ever lost during normalization.

## 4. Verification

- Added [captureDivergence.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/captureDivergence.test.ts) simulating an assistant turn lazily hydrating a KaTeX equation and image mid-scroll; confirms **exactly 1 assistant message** is emitted (never duplicated) with full hydrated content and `images === 1`.
- Live verification step: reload `browser-extension/` in `chrome://extensions` and capture `https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91` **3 consecutive times** to confirm identical `totalMessageCount`, `userMessageCount`, `assistantMessageCount`, and `contentHash`.
