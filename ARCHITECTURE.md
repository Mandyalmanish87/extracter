# EXTRACTER — Architecture & Engineering Specification

**Product:** EXTRACTER — Universal ChatGPT Conversation Extraction & Publishing Engine  
**Architecture:** Local-first, zero-paid-API, privacy-preserving browser application  
**Stack:** React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons, KaTeX (+ mhchem), Mermaid, highlight.js, DOMPurify, JSZip, docx, jsPDF + jspdf-autotable, Vitest + React Testing Library

---

## 1. Core Architectural Principle

```
[Raw Sources: URL | Export ZIP | JSON | HTML | MD | Extension Bridge]
                              │
                              ▼
                  ┌───────────────────────┐
                  │   Import Adapters     │  (version-tolerant, sandboxed, validated)
                  └───────────┬───────────┘
                              │
                              ▼
                  ┌───────────────────────┐
                  │   Media Manager       │  (SHA-256 dedup, SVG sanitize, status tracking)
                  └───────────┬───────────┘
                              │
                              ▼
                  ┌───────────────────────┐
                  │  Canonical UCR Model  │  (36 typed blocks, provenance, branches, report)
                  └───────────┬───────────┘
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
   ┌─────────────────────┐        ┌─────────────────────┐
   │ Reconstruction Eng. │        │ Extraction Report   │
   │ - Original Archive  │        │ - Counts & Warnings │
   │ - Study Book        │        │ - Missing Media     │
   │ - Study Notes       │        │ - Problem Inspector │
   │ - Complete Archive  │        └─────────────────────┘
   └──────────┬──────────┘
              │
              ▼
   ┌─────────────────────────────────────────────────────┐
   │              Independent Export Engines             │
   │  PDF (jsPDF) │ DOCX (docx) │ HTML │ Markdown / ZIP  │
   └──────────────────────────┬──────────────────────────┘
                              │
                              ▼
                 ┌────────────────────────┐
                 │  Fidelity Validator    │  (UCR vs exported artifact audit)
                 └────────────────────────┘
```

Raw imported conversations are **never** converted directly into PDF, DOCX, HTML, or Markdown. Every source is first normalized into the canonical **Universal Content Representation (UCR)**.

---

## 2. Directory Layout

```
src/
├── ucr/
│   ├── types.ts              # Canonical UCR schema (36 block types, messages, media, reports, books)
│   └── helpers.ts            # Block builders, counters, traversal, provenance helpers
├── security/
│   └── sanitize.ts           # URL validation, HTML/SVG sanitization, ZIP path traversal guard
├── media/
│   └── mediaManager.ts       # SHA-256 dedup, MIME checks, dimensions, thumbnails, object URLs
├── parsers/
│   └── markdownToUcr.ts      # Rich Markdown + LaTeX + mhchem + tables + diagrams + code parser
├── importers/
│   ├── types.ts              # ImportAdapter interface & ImportOptions/Result contracts
│   ├── chatgptExportAdapter.ts # Official ZIP & conversations.json (version-tolerant tree mapping)
│   ├── markdownAdapter.ts    # Markdown conversation importer
│   ├── htmlAdapter.ts        # Safe DOMParser HTML importer
│   ├── sharedUrlAdapter.ts   # Public ChatGPT shared URL validator/fetcher with partial handling
│   ├── extensionBridge.ts    # Typed future browser extension capture contract
│   └── index.ts              # Registry & auto-detection dispatcher
├── reconstruction/
│   └── reconstructionEngine.ts # 4 document modes + chapter editing + traceability
├── exporters/
│   ├── types.ts              # Exporter options & result interfaces
│   ├── pdfExporter.ts        # Downloadable binary PDF generator (jsPDF + autotable)
│   ├── docxExporter.ts       # Genuinely editable DOCX generator (docx library)
│   ├── htmlExporter.ts       # Standalone offline-readable HTML with sidebar, search & print CSS
│   └── markdownExporter.ts   # Single Markdown or Markdown+Assets ZIP exporter
├── validation/
│   └── fidelityValidator.ts  # Automated block/link/media/equation fidelity checks across exports
├── storage/
│   └── projectStorage.ts     # Local-first IndexedDB persistence with in-memory fallback
├── datasets/
│   └── syntheticDatasets.ts  # 12 comprehensive synthetic test conversations
├── components/
│   ├── renderers/            # KaTeX, Mermaid, Code, UCR Block & Message renderers
│   ├── Dashboard.tsx
│   ├── ImportScreen.tsx
│   ├── ExtractionReportScreen.tsx
│   ├── ReconstructionEditor.tsx
│   └── ExportScreen.tsx
├── App.tsx
├── main.tsx
└── index.css
```

---

## 3. Universal Content Representation (UCR) Highlights

- **36 Typed Blocks:** `plain_text`, `heading`, `paragraph`, `formatted_text`, `ordered_list`, `unordered_list`, `nested_list`, `blockquote`, `hyperlink`, `image`, `image_caption`, `attachment_ref`, `math_inline`, `math_block`, `matrix`, `aligned_equations`, `chemical_equation`, `code_block`, `terminal_output`, `table`, `toc`, `footnote`, `citation`, `svg_diagram`, `flowchart`, `mermaid_diagram`, `chart`, `audio_ref`, `video_ref`, `transcript`, `warning_box`, `info_callout`, `expandable_section`, `json_block`, `map_ref`, `unknown`.
- **No Silent Drops:** Unknown or unsupported ChatGPT content parts are stored as `unknown` blocks preserving `rawPayload`, `metadata`, and a readable fallback string.
- **Provenance & Traceability:** Every block and reconstructed chapter section stores `sourceMessageId` and `extracted` vs `reconstructed` origin.
- **Branch Preservation:** Message trees store `parentId`, `childrenIds`, `branchId`, and `isActiveBranch`.

---

## 4. Major Technical Risks & Mitigations

| Risk | Mitigation |
|---|---|
| CORS blocks direct browser fetches of `chatgpt.com/share/*` | SharedUrlAdapter validates URL, attempts safe fetch with timeout, catches CORS/network/auth errors honestly, reports partial/blocked status, and guides user to ZIP/HTML/Markdown fallback or future extension bridge. |
| Diverse OpenAI export JSON schemas | Version-tolerant parser supports both tree-based `mapping` objects and flat `messages` arrays, varied `content.content_type` values, and missing optional fields. |
| Malicious HTML / SVG / ZIP slip | `DOMPurify` sanitizes HTML/SVG; ZIP paths checked against `..`, absolute paths, and null bytes; configurable max files and byte limits. |
| Large archives freezing the UI | Incremental parsing with async yields, progress callbacks, `AbortSignal` cancellation, SHA-256 media dedup, and paginated/lazy preview rendering. |
| Complex math / Mermaid in DOCX & PDF | DOCX preserves editable equation text/LaTeX alongside structured Word elements; PDF renders equations cleanly with LaTeX preservation and structured tables/code blocks without clipping. |
| Memory leaks from object URLs | `MediaManager` tracks all generated object URLs and provides `revokeAll()`. |

---

## 5. Testing Strategy & Phase Acceptance Criteria

- **Unit tests (Vitest):** Sanitization, path traversal, URL validation, Markdown/LaTeX/chemistry/table/diagram parser, media deduplication, UCR builders, reconstruction modes, all 4 exporters.
- **Integration tests:** All 12 synthetic datasets imported → reconstructed → exported to PDF, DOCX, HTML, and Markdown/ZIP → audited by `fidelityValidator`.
- **UI tests (React Testing Library):** Core flows across Dashboard, Import, Extraction Report, Reconstruction Editor, and Export screens.
- **Gates per phase:** `tsc --noEmit`, `npm test`, and `npm run build` must pass with zero errors.
