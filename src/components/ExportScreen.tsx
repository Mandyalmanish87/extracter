import { useState } from 'react';
import { CheckCircle2, Download, FileCode, FileText, Globe, Loader2, ShieldCheck } from 'lucide-react';
import type { BookDocument, ExtracterProject } from '../ucr/types';
import { exportDocx, exportHtml, exportMarkdown, exportPdf, openVectorPrintPdf, type ExportFormat } from '../exporters';
import { validateExportFidelityDeep, type FidelityAuditResult } from '../validation/fidelityValidator';

interface ExportScreenProps {
  project: ExtracterProject;
  book: BookDocument;
  onUpdateBook: (book: BookDocument) => void;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function ExportScreen({ project, book, onUpdateBook }: ExportScreenProps) {
  const [busyFormat, setBusyFormat] = useState<ExportFormat | null>(null);
  const [mdZip, setMdZip] = useState(true);
  const [htmlTheme, setHtmlTheme] = useState<'light' | 'dark'>('light');
  const [audits, setAudits] = useState<Partial<Record<ExportFormat, FidelityAuditResult>>>({});
  const [lastMsg, setLastMsg] = useState<string | null>(null);

  const runExport = async (format: ExportFormat) => {
    setBusyFormat(format);
    setLastMsg(null);
    try {
      const ctx = { book, media: project.media };
      let result;
      if (format === 'pdf') {
        result = await exportPdf(ctx, { pageSize: book.settings.pageSize });
      } else if (format === 'docx') {
        result = await exportDocx(ctx);
      } else if (format === 'html') {
        result = await exportHtml(ctx, { embedAssets: true, theme: htmlTheme });
      } else {
        result = await exportMarkdown(ctx, { asZip: mdZip, includeFrontmatter: true });
      }
      const audit = await validateExportFidelityDeep(book, result);
      setAudits((prev) => ({ ...prev, [format]: audit }));
      triggerDownload(result.blob, result.filename);
      setLastMsg(
        `Exported ${result.filename} (${(result.sizeBytes / 1024).toFixed(1)} KB) · Fidelity score: ${audit.scorePercent}% (${audit.matchedItems}/${audit.checkedItems} blocks verified)`
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const cards: { id: ExportFormat; title: string; subtitle: string; icon: React.ReactNode }[] = [
    {
      id: 'pdf',
      title: 'PDF Publication',
      subtitle: 'A4/Letter/A5, cover page, TOC, page numbers, headers, footers, clickable links, tables & equations.',
      icon: <FileText className="h-5 w-5 text-[#aa88ff]" />,
    },
    {
      id: 'docx',
      title: 'Microsoft Word (.docx)',
      subtitle: 'Genuinely editable Word headings, paragraphs, tables, embedded images, hyperlinks & page numbering.',
      icon: <FileText className="h-5 w-5 text-blue-400" />,
    },
    {
      id: 'html',
      title: 'Standalone HTML',
      subtitle: 'Offline-readable single HTML file with live search, navigation sidebar, print stylesheet & embedded assets.',
      icon: <Globe className="h-5 w-5 text-emerald-400" />,
    },
    {
      id: 'markdown',
      title: 'Markdown / Project ZIP',
      subtitle: 'Clean Markdown with YAML frontmatter, LaTeX equations, GFM tables, code fences & optional assets ZIP.',
      icon: <FileCode className="h-5 w-5 text-amber-300" />,
    },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <header className="border-b border-[#2a2a2a] pb-6">
        <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#aa88ff]">Step 4 · Publishing</div>
        <h1 className="mt-1 font-editorial text-3xl text-[#f4f5f0]">Export Studio</h1>
        <p className="mt-1 text-sm text-[#8f968f]">
          Every export format renders independently from the canonical UCR document model and runs an automated fidelity
          check before download.
        </p>
      </header>

      {/* Book Metadata Settings */}
      <section className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6">
        <h2 className="mb-4 text-xs font-mono uppercase tracking-[0.14em] text-[#8f968f]">Publication Settings</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-xs text-[#9aa09a]">
            Book Title
            <input
              type="text"
              value={book.settings.title}
              onChange={(e) =>
                onUpdateBook({ ...book, settings: { ...book.settings, title: e.target.value } })
              }
              className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#000000] px-3 py-2 text-sm text-[#eceee9]"
            />
          </label>
          <label className="block text-xs text-[#9aa09a]">
            Subtitle
            <input
              type="text"
              value={book.settings.subtitle}
              onChange={(e) =>
                onUpdateBook({ ...book, settings: { ...book.settings, subtitle: e.target.value } })
              }
              className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#000000] px-3 py-2 text-sm text-[#eceee9]"
            />
          </label>
          <label className="block text-xs text-[#9aa09a]">
            Page Size (PDF)
            <select
              value={book.settings.pageSize}
              onChange={(e) =>
                onUpdateBook({
                  ...book,
                  settings: { ...book.settings, pageSize: e.target.value as 'A4' | 'Letter' | 'A5' },
                })
              }
              className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#000000] px-3 py-2 text-sm text-[#eceee9]"
            >
              <option value="A4">A4 (210 × 297 mm)</option>
              <option value="Letter">US Letter</option>
              <option value="A5">A5 Compact Book</option>
            </select>
          </label>
          <label className="block text-xs text-[#9aa09a]">
            HTML Theme
            <select
              value={htmlTheme}
              onChange={(e) => setHtmlTheme(e.target.value as 'light' | 'dark')}
              className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#000000] px-3 py-2 text-sm text-[#eceee9]"
            >
              <option value="light">Editorial Light (Print-friendly)</option>
              <option value="dark">Charcoal Dark</option>
            </select>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap gap-5 text-xs text-[#c3c9c2]">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={book.settings.includeCoverPage}
              onChange={(e) =>
                onUpdateBook({
                  ...book,
                  settings: { ...book.settings, includeCoverPage: e.target.checked },
                })
              }
              className="accent-[#aa88ff]"
            />
            Cover Page
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={book.settings.includeToc}
              onChange={(e) =>
                onUpdateBook({
                  ...book,
                  settings: { ...book.settings, includeToc: e.target.checked },
                })
              }
              className="accent-[#aa88ff]"
            />
            Table of Contents
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={book.settings.includePageNumbers}
              onChange={(e) =>
                onUpdateBook({
                  ...book,
                  settings: { ...book.settings, includePageNumbers: e.target.checked },
                })
              }
              className="accent-[#aa88ff]"
            />
            Page Numbers
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={mdZip}
              onChange={(e) => setMdZip(e.target.checked)}
              className="accent-[#aa88ff]"
            />
            Bundle Markdown + Assets as ZIP
          </label>
        </div>
      </section>

      {lastMsg && (
        <div className="flex items-center gap-2.5 rounded-lg border border-[#aa88ff]/40 bg-[#aa88ff]/10 px-4 py-3 text-xs text-[#e6ddff]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#aa88ff]" />
          {lastMsg}
        </div>
      )}

      {/* 4 Independent Export Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {cards.map((card) => {
          const audit = audits[card.id];
          return (
            <div
              key={card.id}
              className="flex flex-col justify-between rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6"
            >
              <div>
                <div className="flex items-center gap-3">
                  <div className="rounded-lg border border-[#2a2a2a] bg-[#181b1e] p-2.5">{card.icon}</div>
                  <h3 className="text-base font-semibold text-[#eceee9]">{card.title}</h3>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#8f968f]">{card.subtitle}</p>
                {audit && (
                  <div className="mt-3 inline-flex items-center gap-1.5 rounded bg-[#181b1e] px-2.5 py-1 text-[11px] font-mono text-[#aa88ff]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Fidelity {audit.scorePercent}% ({audit.matchedItems}/{audit.checkedItems})
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={busyFormat !== null}
                onClick={() => void runExport(card.id)}
                className="mt-5 inline-flex items-center justify-center gap-2 rounded-md bg-[#aa88ff] px-4 py-2.5 text-sm font-semibold text-[#000000] transition hover:bg-[#bb9fff] disabled:opacity-50"
              >
                {busyFormat === card.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export {card.id.toUpperCase()}
              </button>
              {card.id === 'pdf' && (
                <button
                  type="button"
                  onClick={() => openVectorPrintPdf({ book, media: project.media })}
                  className="mt-2 inline-flex items-center justify-center gap-2 rounded-md border border-[#2a2a2a] bg-[#191c1f] px-4 py-2 text-xs font-medium text-[#eceee9] transition hover:border-[#aa88ff]/60"
                >
                  Vector Print PDF (KaTeX Math)
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
