# REAL_ARCHIVE_AUDIT.md — Phase 1.5 Real-World Archive Validation

> **Status: Awaiting User's Official ChatGPT Export ZIP**  
> No personal `.zip` archive was present in `c:\Users\mandy\Downloads\extracter` during this audit pass.  
> Per policy, this report does **not** claim that a real personal ChatGPT archive has been imported yet.

## 1. Existing Implementation Audit

| Module | Status | Findings |
|---|---|---|
| `src/App.tsx` | **Fixed** | Was defaulting to `study_book`; changed to `original_archive` on both new imports and opening saved projects. |
| `src/importers/chatgptExportAdapter.ts` | **Hardened** | Added sharded `conversations-000.json` support, `sediment://` + stripped ID matching, `dalle-generations/` folder detection, `metadata.dalle.prompt` captions, `thoughts` & `reasoning_recap` handling, `metadata.content_references` citation extraction, `\ue200...\ue201` marker stripping, chronological `create_time` branch sorting, and `ArchiveInventory`. |
| `src/security/sanitize.ts` | **Verified** | Preserves `data-message-author-role` and `data-role` while stripping scripts/event handlers; blocks Zip Slip paths. |
| `src/exporters/latexToOmml.ts` | **Added** | Real recursive-descent LaTeX/mhchem → native Word OMML (`<m:oMath>`) converter using `docx` v9 math builders. |
| `src/exporters/docxExporter.ts` | **Fixed** | Replaced fake `Cambria Math` text runs with native editable `<m:oMath>` equations and added clickable hyperlinks on `citation` blocks. |
| `src/exporters/printPdfExporter.ts` | **Added** | Print-ready vector PDF pipeline using KaTeX/MathML + CSS `@page` rules, headers, footers, page numbers, and `break-inside: avoid`. |
| `src/validation/fidelityValidator.ts` | **Upgraded** | Added `validateExportFidelityDeep()` to unzip & inspect `word/document.xml` (`<m:oMath>`, `<w:tbl>`, `<w:hyperlink>`, `word/media/*`), Markdown ZIP `assets/*` paths, HTML completeness/script safety, and PDF `%PDF-` header/page count. |

## 2. How to Run Your Real Archive Locally

1. Start the app: `npm run dev`
2. Open the **Import** screen.
3. Drop your official ChatGPT data export `.zip` (processed 100% locally in your browser; never uploaded).
4. Inspect the **Archive Structure Inventory** on the **Extraction Report** screen for exact `schemaVariants`, `contentTypesSeen`, `mediaCount`, `hasDalleFolder`, and `skippedUnsafePaths`.
5. Note that **Original Archive** is now enforced as the default mode.
