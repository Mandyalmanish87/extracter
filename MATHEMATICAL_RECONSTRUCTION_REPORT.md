# MATHEMATICAL_RECONSTRUCTION_REPORT.md

## 1. Exact Causes of Malformed Math

1. **Markdown-escaped subscripts (`\_0^L`)** leaked directly into LaTeX math mode.
2. **Broken backtick-dollar delimiters (`` `$`...`$` ``)** prevented inline math parsing.
3. **Unicode minus (`−`, `U+2212`)** inside LaTeX expressions caused inconsistent rendering across KaTeX and OMML.
4. **KaTeX `.katex-html` visual duplicate copy** risked leaking plain Unicode (`sin2θ=1−cos2θ2`) alongside the MathML `annotation[encoding="application/x-tex"]`.
5. **Extension HTML `<p>$$...$$</p>` blocks** were previously parsed as flat paragraphs instead of real `math_block` UCR nodes inside `htmlAdapter.ts`.

## 2. Fixes Implemented

- Added **[mathNormalizer.ts](file:///c:/Users/mandy/Downloads/extracter/src/parsers/mathNormalizer.ts)** (`normalizeLatexExpression`, `normalizeExtractedProse`) fixing `\_` → `_`, `\^` → `^`, `\u2212` → `-`, zero-width characters, and `` `$`...`$` `` → `$...$`.
- Updated **[markdownToUcr.ts](file:///c:/Users/mandy/Downloads/extracter/src/parsers/markdownToUcr.ts)** to normalize inline and display LaTeX while preserving the original string in `metadata.originalLatex`.
- Updated **[htmlAdapter.ts](file:///c:/Users/mandy/Downloads/extracter/src/importers/htmlAdapter.ts)** to route `<p>` blocks containing `$$...$$` / `\[...\]` through `parseMarkdownToBlocks()`.
- Updated **[capture.js](file:///c:/Users/mandy/Downloads/extracter/browser-extension/capture.js)** to replace `.katex-display` as `<p>$$tex$$</p>`, inline `.katex` as `<span>$tex$</span>`, and strip `.katex-html` duplicates.

## 3. Cross-Exporter Regression Test

Verified in **[mathAndFullCapture.test.ts](file:///c:/Users/mandy/Downloads/extracter/src/test/mathAndFullCapture.test.ts)** against the full trigonometric normalization derivation:
- **UCR:** `>= 6` distinct math blocks detected.
- **Markdown:** Valid LaTeX delimiters, zero `\_` or `` `$` `` corruption.
- **HTML:** Deep fidelity passed with `<math>` elements.
- **DOCX:** Deep fidelity passed with `>= 6` native Word OMML (`<m:oMath>`) equations.
- **PDF:** Deep fidelity passed with valid `%PDF-` binary header; vector KaTeX MathML output available via **Vector Print PDF (KaTeX Math)**.
