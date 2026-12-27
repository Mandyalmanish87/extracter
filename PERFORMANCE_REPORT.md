# PERFORMANCE_REPORT.md — Phase 1.5

## Observed Measurements (Vitest + jsdom Environment)

| Workload | Result |
|---|---|
| 12-dataset suite (170+ messages) import + reconstruction + 4 exports + fidelity audit | **~207 ms** |
| Phase 1.5 real-schema ZIP (`dalle-generations`, `thoughts`, `content_references`, OMML DOCX, MD ZIP, HTML, PDF) | **~64 ms** |
| Total test suite (3 files, 12 tests) | **~2.6 s** |

## Optimizations Already In Place

- Async UI yields during large archive parsing (`setTimeout(r, 0)` every 10 conversations).
- `AbortSignal` cancellation support on import.
- SHA-256 content-hash media deduplication.
- Paginated message rendering (`visibleLimit = 40`) in Original Conversation view.
- `Image` dimension/thumbnail probing skipped cleanly in non-browser/jsdom environments (reduced test runtime from `>4s` to `~2ms`).

## Pending Measurements

- Multi-hundred-MB real ChatGPT export archives with hundreds of PNG/JPEG attachments should be benchmarked in a live browser once the user supplies their archive locally.
