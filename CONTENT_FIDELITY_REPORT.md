# CONTENT_FIDELITY_REPORT.md — Phase 1.5

> **Status: Verified on Synthetic + Real-Schema Regression Fixtures; Pending User's Personal ZIP**

## Discovered Defects & Fixes

1. **Default mode violated Original Archive rule** (`src/App.tsx`):
   - *Before:* Hardcoded `study_book` on import and project open.
   - *After:* Enforced `original_archive` everywhere by default.
2. **Real OpenAI citation marker garbage (`\ue200cite\ue202...\ue201`)**:
   - *Before:* Passed straight into paragraph text.
   - *After:* Stripped cleanly while structured `metadata.content_references` are extracted as traceable `citation` blocks.
3. **`sediment://` and `dalle-generations/` pointers**:
   - *Before:* Only basic `base.includes(rawId)` matching.
   - *After:* Matches stripped `file-`/`file_` IDs, scans nested `dalle-generations/` folders, and preserves `metadata.dalle.prompt` captions.
4. **Reasoning / `thoughts` content types**:
   - *Before:* Emitted as raw `unknown` JSON blocks.
   - *After:* Preserved cleanly as collapsible `expandable_section` blocks (`reasoning_recap` as `info_callout`).
5. **Deterministic branch ordering**:
   - *Before:* Relied on raw `children` array order.
   - *After:* Sorts `children` chronologically by `create_time` when present.
6. **DOCX citations dropped URLs and omitted text from fidelity audit**:
   - *Before:* `case 'citation'` emitted plain text without clickable hyperlink and omitted `textCollector.push`.
   - *After:* Emits clickable `ExternalHyperlink` and records text for verification.
