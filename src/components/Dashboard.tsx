import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  FileUp,
  Globe,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ExtracterProject } from '../ucr/types';
import { SYNTHETIC_DATASETS, type SyntheticDatasetEntry } from '../datasets/syntheticDatasets';
import { validateChatGptShareUrl } from '../security/sanitize';
import { sharedUrlAdapter, type ImportResult } from '../importers';

interface DashboardProps {
  projects: ExtracterProject[];
  onNewImport: () => void;
  onOpenProject: (project: ExtracterProject) => void;
  onDeleteProject: (id: string) => void;
  onImported: (result: ImportResult) => void;
  onLoadSyntheticSuite: () => void;
  onLoadSingleDataset: (dataset: SyntheticDatasetEntry) => void;
}

const FILTER_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'complete', label: 'Complete' },
  { id: 'partial', label: 'Partial' },
  { id: 'chatgpt-shared-url', label: 'Shared URL' },
  { id: 'chatgpt-export', label: 'ZIP / JSON' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'html', label: 'HTML' },
];

export function Dashboard({
  projects,
  onNewImport,
  onOpenProject,
  onDeleteProject,
  onImported,
  onLoadSyntheticSuite,
  onLoadSingleDataset,
}: DashboardProps) {
  const [activeFilter, setActiveFilter] = useState('all');
  const [urlInput, setUrlInput] = useState('');
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const urlValidation = useMemo(() => {
    if (!urlInput.trim()) return null;
    return validateChatGptShareUrl(urlInput);
  }, [urlInput]);

  const filteredProjects = useMemo(() => {
    if (activeFilter === 'all') return projects;
    if (activeFilter === 'complete' || activeFilter === 'partial') {
      return projects.filter((p) => p.report.status === activeFilter);
    }
    return projects.filter((p) => p.report.sourceAdapter === activeFilter);
  }, [projects, activeFilter]);

  const handleQuickUrlExtract = async () => {
    if (!urlValidation?.valid) return;
    setLoadingUrl(true);
    setUrlError(null);
    try {
      const result = await sharedUrlAdapter.importUrl!(urlInput);
      if (result.project.report.totalMessages === 0) {
        setUrlError(
          result.warnings[0] ||
            'Direct fetch blocked by browser CORS. Use the Import screen for Browser-Assisted HTML or Chrome Extension capture.'
        );
      } else {
        onImported(result);
      }
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Invalid ChatGPT shared URL.');
    } finally {
      setLoadingUrl(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-6 py-10">
      {/* Hero + Primary Shared URL Extractor */}
      <section className="space-y-6 border-b border-[#2a2a2a] pb-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <h1 className="text-3xl leading-tight font-semibold tracking-tight text-[#f4f5f0] md:text-4xl">
              Turn ChatGPT conversations into structured academic books.
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-[#9aa09a]">
              Local-first extraction into Universal Content Representation (UCR)—preserving equations,
              circuit diagrams, chemistry, code, tables, branches, and media—exported to PDF, DOCX,
              HTML, or Markdown.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onNewImport}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#aa88ff] px-5 py-2.5 text-sm font-semibold text-[#000000] transition hover:bg-[#bb9fff]"
            >
              <FileUp className="h-4 w-4" />
              New Extraction
            </button>
            <button
              type="button"
              onClick={onLoadSyntheticSuite}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#16191c] px-4 py-2.5 text-sm font-medium text-[#eceee9] transition hover:border-[#aa88ff]/50"
            >
              <Sparkles className="h-4 w-4 text-[#aa88ff]" />
              Load 12-Dataset QA Suite
            </button>
          </div>
        </div>

        {/* Inline Shared URL Input */}
        <div className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-5">
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                setUrlError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && urlValidation?.valid && !loadingUrl) {
                  void handleQuickUrlExtract();
                }
              }}
              placeholder="https://chatgpt.com/share/..."
              aria-label="ChatGPT shared conversation URL"
              className="min-w-0 flex-1 rounded-md border border-[#2a2a2a] bg-[#000000] px-4 py-2.5 text-sm text-[#eceee9] placeholder:text-[#5c635c] focus:border-[#aa88ff] focus:outline-none"
            />
            <button
              type="button"
              disabled={loadingUrl || !urlValidation?.valid}
              onClick={() => void handleQuickUrlExtract()}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#aa88ff] px-5 py-2.5 text-sm font-semibold text-[#000000] transition hover:bg-[#bb9fff] disabled:opacity-40"
            >
              {loadingUrl ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
              Extract URL
            </button>
          </div>

          {urlValidation && (
            <div
              className={`mt-2 flex items-center gap-1.5 text-xs ${
                urlValidation.valid ? 'text-[#aa88ff]' : 'text-amber-300'
              }`}
            >
              {urlValidation.valid ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Valid shared link ({urlValidation.shareId})
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {urlValidation.reason}
                </>
              )}
            </div>
          )}

          {urlError && (
            <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/8 p-3 text-xs text-amber-100">
              {urlError}
              <button
                type="button"
                onClick={onNewImport}
                className="mt-1.5 block cursor-pointer text-[#aa88ff] underline"
              >
                Open Import Screen (Extension &amp; Browser-Assisted Fallback) →
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Saved Projects */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xs font-mono uppercase tracking-[0.14em] text-[#8f968f]">
            Saved Extractions ({filteredProjects.length})
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {FILTER_CHIPS.map((chip) => {
              const isActive = activeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setActiveFilter(chip.id)}
                  className={`cursor-pointer rounded px-2.5 py-1 text-[11px] font-medium transition ${
                    isActive
                      ? 'bg-[#aa88ff] text-[#000000]'
                      : 'border border-[#2a2a2a] bg-[#0a0a0a] text-[#9aa09a] hover:text-[#eceee9]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        {filteredProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2a2a2a] bg-[#0a0a0a] p-10 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-[#5f665f]" />
            <h3 className="mt-3 text-base font-medium text-[#eceee9]">No matching extractions</h3>
            <p className="mx-auto mt-1 max-w-md text-sm text-[#8f968f]">
              Extract a shared URL, import an official ChatGPT export ZIP/JSON, or click any QA
              fixture below to test the full pipeline immediately.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((p) => (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-5 transition hover:border-[#aa88ff]/40"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider ${
                        p.report.status === 'complete'
                          ? 'bg-[#aa88ff]/15 text-[#aa88ff]'
                          : p.report.status === 'partial'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-red-500/15 text-red-300'
                      }`}
                    >
                      {p.report.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(p.id)}
                      title="Delete project"
                      className="cursor-pointer rounded p-1 text-[#666d66] hover:bg-[#1e2226] hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <h3 className="mt-3 line-clamp-2 text-base font-semibold text-[#eceee9]">
                    {p.name}
                  </h3>
                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#2a2a2a] pt-3 text-center">
                    <div>
                      <div className="font-mono text-sm font-semibold text-[#eceee9]">
                        {p.report.totalMessages}
                      </div>
                      <div className="text-[10px] text-[#7c837c]">Messages</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold text-[#eceee9]">
                        {p.report.equations}
                      </div>
                      <div className="text-[10px] text-[#7c837c]">Equations</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold text-[#eceee9]">
                        {p.report.codeBlocks + p.report.tables}
                      </div>
                      <div className="text-[10px] text-[#7c837c]">Code/Tables</div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[#2a2a2a] pt-3">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#7c837c]">
                    <Clock className="h-3 w-3" />
                    {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenProject(p)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[#aa88ff] hover:underline"
                  >
                    Open
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Clickable Real Test Fixtures */}
      <section className="border-t border-[#2a2a2a] pt-8">
        <h2 className="mb-4 text-xs font-mono uppercase tracking-[0.14em] text-[#8f968f]">
          Real Test Fixtures ({SYNTHETIC_DATASETS.length} — click any card to extract)
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {SYNTHETIC_DATASETS.map((ds) => (
            <button
              key={ds.id}
              type="button"
              onClick={() => onLoadSingleDataset(ds)}
              className="cursor-pointer rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-3.5 text-left transition hover:border-[#aa88ff]/50"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#aa88ff]">
                {ds.category}
              </div>
              <div className="mt-1 text-xs font-medium text-[#eceee9]">{ds.title}</div>
              <div className="mt-1 text-[11px] leading-snug text-[#7c837c]">{ds.description}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
