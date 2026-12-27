# EXPORT_FIDELITY_REPORT.md — Phase 1.5

## Automated Deep Artifact Verification

All four export formats are now inspected at the binary/XML/ZIP level by `validateExportFidelityDeep()`:

| Format | Deep Checks Performed | Real-Schema Fixture Result |
|---|---|---|
| **DOCX** | Unzips `.docx`, parses `word/document.xml`, verifies `<m:oMath>` native Word equations, `<w:tbl>` tables, `<w:hyperlink>`, `<w:p>`, and `word/media/*`. | **Passed** (`ommlEquationCount >= 2`, `tableCount >= 1`, `hyperlinkCount >= 1`) |
| **Markdown ZIP** | Unzips `.zip`, checks `book.md`, `manifest.json`, and confirms every `![...](assets/...)` path exists in the archive. | **Passed** (`0` missing asset paths) |
| **HTML** | Verifies `<!doctype html>...</html>`, `<math>`/math elements, tables/figures, and zero injected untrusted `<script>` tags. | **Passed** |
| **PDF (Binary + Vector Print)** | Checks `%PDF-` header and `/Type /Page` count for `jsPDF` binary; verifies `<math>` MathML and `@page` rules in `buildVectorPrintPdfHtml()`. | **Passed** |

## Known Remaining Limitations

- **Direct binary `jsPDF` equations:** Binary `jsPDF` export still draws equations as structured LaTeX boxes; for true publication-grade vector fractions/integrals/matrices, use the new **Vector Print PDF (KaTeX Math)** button in Export Studio.
- **DOCX Matrix Layout:** `latexToOmml.ts` converts fractions, radicals, sums, integrals, subscripts/superscripts, brackets, functions, Greek letters, and `\ce{...}` chemistry into native `<m:oMath>`, while multi-row matrices split cleanly onto separate aligned OMML lines rather than `<m:m>` matrix grids.
- **Real Personal Archive:** Final visual inspection of your personal ChatGPT export PDF/DOCX/HTML/MD requires you to supply your local `.zip`.
