import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Chrome,
  FileArchive,
  Globe,
  Loader2,
  Plug,
  PlugZap,
  Upload,
} from 'lucide-react';
import {
  importFileAuto,
  importSharedPageHtml,
  markdownAdapter,
  sharedUrlAdapter,
  type ImportProgress,
  type ImportResult,
} from '../importers';
import { validateChatGptShareUrl } from '../security/sanitize';

export type ExtensionConnectionState = 'checking' | 'connected' | 'disconnected' | 'unsupported';

interface ImportScreenProps {
  extState: ExtensionConnectionState;
  extVersion: string | null;
  onImported: (result: ImportResult) => void;
  onLoadSyntheticSuite: () => void;
}

export function ImportScreen({ extState, extVersion, onImported, onLoadSyntheticSuite }: ImportScreenProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [urlInput, setUrlInput] = useState('');
  const [browserHtmlInput, setBrowserHtmlInput] = useState('');
  const [showAssistedFallback, setShowAssistedFallback] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const urlValidation = useMemo(() => {
    if (!urlInput.trim()) return null;
    return validateChatGptShareUrl(urlInput);
  }, [urlInput]);

  const handleUrlImport = async () => {
    setError(null);
    setFallbackNotice(null);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await sharedUrlAdapter.importUrl!(urlInput, {
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (result.project.report.totalMessages === 0) {
        setError(
          result.warnings[0] ||
            'Direct retrieval is blocked by browser security. Use the EXTRACTER Chrome Extension to capture the open shared conversation.'
        );
        setFallbackNotice(result.fallbackSuggestion ?? null);
        setShowInstallHelp(true);
      } else {
        onImported(result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid ChatGPT shared URL.');
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const handleBrowserAssistedHtml = async () => {
    if (!browserHtmlInput.trim()) return;
    setError(null);
    setFallbackNotice(null);
    setLoading(true);
    try {
      const label = urlValidation?.normalizedUrl || 'https://chatgpt.com/share/captured-html';
      const result = await importSharedPageHtml(browserHtmlInput, label, {
        onProgress: setProgress,
      });
      if (result.project.report.totalMessages === 0) {
        setError(
          result.warnings[0] ||
            'No rendered conversation messages were found in this HTML. A ChatGPT page shell cannot be imported without rendered messages.'
        );
        setFallbackNotice(result.fallbackSuggestion ?? null);
        setShowInstallHelp(true);
      } else {
        onImported(result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse captured HTML.');
    } finally {
      setLoading(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setError(null);
    setFallbackNotice(null);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await importFileAuto(file, {
        signal: controller.signal,
        onProgress: setProgress,
      });
      onImported(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import file.');
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const handlePasteImport = async () => {
    if (!pasteInput.trim()) return;
    setError(null);
    setFallbackNotice(null);
    setLoading(true);
    try {
      const result = await markdownAdapter.importText!(pasteInput, 'pasted-conversation.md', {
        projectName: 'Pasted Conversation',
      });
      onImported(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse pasted text.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-6 py-10">
      <header className="border-b border-[#2a2a2a] pb-6">
        <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#aa88ff]">
          Step 1 · Primary Import
        </div>
        <h1 className="mt-1 font-editorial text-3xl text-[#f4f5f0]">
          Extract a Shared ChatGPT Conversation
        </h1>
        <p className="mt-2 text-sm text-[#9aa09a]">
          Paste a single public ChatGPT share link—no full-account export required. When browser CORS blocks direct
          retrieval, use the real EXTRACTER Chrome Extension to capture the open shared conversation locally.
        </p>
      </header>

      {/* PRIMARY: Shared ChatGPT Conversation URL */}
      <section className="rounded-xl border border-[#aa88ff]/40 bg-[#0a0a0a] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-semibold text-[#f4f5f0]">
            <Globe className="h-5 w-5 text-[#aa88ff]" />
            ChatGPT Shared Conversation URL
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-wider ${
              extState === 'connected'
                ? 'border-[#aa88ff]/50 bg-[#aa88ff]/15 text-[#aa88ff]'
                : extState === 'disconnected'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-[#2a2a2a] bg-[#1a1e1a] text-[#8f968f]'
            }`}
          >
            {extState === 'connected' ? (
              <>
                <PlugZap className="h-3 w-3" />
                Extension Connected (v{extVersion})
              </>
            ) : extState === 'disconnected' ? (
              <>
                <Plug className="h-3 w-3" />
                Extension Not Connected
              </>
            ) : extState === 'unsupported' ? (
              <>
                <AlertCircle className="h-3 w-3" />
                Extension Unsupported
              </>
            ) : (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                Checking Extension…
              </>
            )}
          </span>
        </div>

        <p className="mt-1.5 text-xs text-[#9aa09a]">
          Supported format: <code className="text-[#dce2dc]">https://chatgpt.com/share/&lt;id&gt;</code> or{' '}
          <code className="text-[#dce2dc]">https://chat.openai.com/share/&lt;id&gt;</code>
        </p>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && urlValidation?.valid && !loading) {
                void handleUrlImport();
              }
            }}
            placeholder="https://chatgpt.com/share/..."
            aria-label="ChatGPT shared conversation URL"
            className="flex-1 rounded-md border border-[#2a2a2a] bg-[#000000] px-4 py-3 text-sm text-[#eceee9] placeholder:text-[#5c635c] focus:border-[#aa88ff] focus:outline-none"
          />
          <button
            type="button"
            disabled={loading || !urlValidation?.valid}
            onClick={() => void handleUrlImport()}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-[#aa88ff] px-6 py-3 text-sm font-semibold text-[#000000] transition hover:bg-[#bb9fff] disabled:opacity-40"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
            Extract Conversation
          </button>
        </div>

        {/* Live URL Validation */}
        {urlValidation && (
          <div
            className={`mt-2.5 flex items-center gap-1.5 text-xs ${
              urlValidation.valid ? 'text-[#aa88ff]' : 'text-amber-300'
            }`}
          >
            {urlValidation.valid ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Valid shared conversation URL ({urlValidation.shareId})
              </>
            ) : (
              <>
                <AlertCircle className="h-3.5 w-3.5" />
                {urlValidation.reason}
              </>
            )}
          </div>
        )}

        {/* Progress Indicator */}
        {loading && progress && (
          <div className="mt-4 rounded-lg border border-[#2a2a2a] bg-[#0f1113] p-3.5">
            <div className="flex items-center justify-between text-xs text-[#eceee9]">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#aa88ff]" />
                {progress.message}
              </span>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="text-red-400 hover:underline"
              >
                Cancel
              </button>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#22262a]">
              <div
                className="h-full bg-[#aa88ff] transition-all"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Honest Error Banner */}
        {error && (
          <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/8 p-4 text-sm text-amber-100">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-medium">{error}</p>
                {fallbackNotice && (
                  <p className="mt-1.5 text-xs leading-relaxed text-amber-100/85">{fallbackNotice}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Install / Load Chrome Extension Instructions */}
        <div className="mt-4 flex flex-wrap gap-4 border-t border-[#222723] pt-4 text-xs">
          <button
            type="button"
            onClick={() => setShowInstallHelp((v) => !v)}
            className="inline-flex items-center gap-1.5 font-medium text-[#aa88ff] hover:underline"
          >
            <Chrome className="h-3.5 w-3.5" />
            {showInstallHelp ? 'Hide Chrome Extension Instructions' : 'Install / Load Chrome Extension'}
          </button>
          <button
            type="button"
            onClick={() => setShowAssistedFallback((v) => !v)}
            className="font-medium text-[#b7bdb7] hover:text-[#eceee9] hover:underline"
          >
            {showAssistedFallback
              ? 'Hide Captured HTML Import'
              : 'Import a Captured Shared Conversation HTML'}
          </button>
        </div>

        {showInstallHelp && (
          <div className="mt-3 space-y-3 rounded-lg border border-[#2a2a2a] bg-[#0f1113] p-4 text-xs leading-relaxed text-[#c3c9c2]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[#eceee9]">
                Install the EXTRACTER Chrome Extension (Manifest V3)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="/downloads/extracter-chrome-extension-v1.0.0.zip"
                  download="extracter-chrome-extension-v1.0.0.zip"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#aa88ff] px-3 py-1.5 text-[11px] font-semibold text-[#000000] transition hover:bg-[#bb9fff]"
                >
                  Download Extension (.zip)
                </a>
                <a
                  href="https://github.com/Mandyalmanish87/extracter/releases/tag/v1.0.0"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2a2a2a] bg-[#181b1e] px-3 py-1.5 text-[11px] font-medium text-[#eceee9] transition hover:border-[#aa88ff]/60"
                >
                  GitHub Release
                </a>
              </div>
            </div>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Download and unzip <code className="text-[#aa88ff]">extracter-chrome-extension-v1.0.0.zip</code>.</li>
              <li>Open <code className="text-[#aa88ff]">chrome://extensions</code> in Chrome.</li>
              <li>Enable <strong>Developer mode</strong> (top-right toggle).</li>
              <li>Click <strong>Load unpacked</strong> and select the unzipped folder (containing <code className="text-[#dce2dc]">manifest.json</code>).</li>
              <li>Open any public <code className="text-[#dce2dc]">https://chatgpt.com/share/...</code> link in Chrome and wait for it to finish rendering.</li>
              <li>Click the <strong>EXTRACTER</strong> toolbar icon and press <strong>Capture This Conversation</strong>.</li>
            </ol>
          </div>
        )}

        {showAssistedFallback && (
          <div className="mt-3 space-y-3 rounded-lg border border-[#2a2a2a] bg-[#0f1113] p-4">
            <div className="text-xs font-semibold text-[#eceee9]">
              Import a Captured Shared Conversation HTML
            </div>
            <p className="text-xs leading-relaxed text-[#9aa09a]">
              Requires HTML containing the <strong>actual rendered conversation messages</strong> (not a raw page
              shell from View Source / incomplete Ctrl+S). If only a page shell is detected, extraction will be
              rejected honestly and guide you to the Chrome Extension.
            </p>
            <textarea
              value={browserHtmlInput}
              onChange={(e) => setBrowserHtmlInput(e.target.value)}
              rows={5}
              placeholder="Paste captured HTML containing rendered [data-message-author-role] messages…"
              className="w-full rounded-md border border-[#2a2a2a] bg-[#000000] p-3 font-mono text-xs text-[#eceee9] placeholder:text-[#5c635c] focus:border-[#aa88ff] focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={loading || !browserHtmlInput.trim()}
                onClick={() => void handleBrowserAssistedHtml()}
                className="rounded-md bg-[#aa88ff] px-4 py-2 text-xs font-semibold text-[#000000] disabled:opacity-40"
              >
                Parse Captured HTML
              </button>
            </div>
          </div>
        )}
      </section>

      {/* SECONDARY: File Import (HTML, Markdown, JSON, Official ZIP) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border-2 border-dashed p-8 text-center transition ${
          dragActive ? 'border-[#aa88ff] bg-[#aa88ff]/5' : 'border-[#2a2a2a] bg-[#0a0a0a]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.json,.md,.markdown,.txt,.html,.htm"
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <FileArchive className="mx-auto h-8 w-8 text-[#8f968f]" />
        <h2 className="mt-3 text-base font-medium text-[#eceee9]">
          Secondary: Import Saved HTML, Markdown, JSON, or Export ZIP
        </h2>
        <p className="mx-auto mt-1 max-w-lg text-xs text-[#8f968f]">
          Supports captured shared <code className="text-[#c3c9c2]">.html</code> pages,{' '}
          <code className="text-[#c3c9c2]">.md</code> transcripts, <code className="text-[#c3c9c2]">.json</code>, and
          optional official OpenAI <code className="text-[#c3c9c2]">.zip</code> archives.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#1c1c1c] px-4 py-2 text-xs font-medium text-[#eceee9] hover:border-[#aa88ff]/50 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Choose File
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onLoadSyntheticSuite}
            className="rounded-md border border-[#2a2a2a] bg-[#16191c] px-4 py-2 text-xs text-[#9aa09a] hover:border-[#aa88ff]/40 hover:text-[#eceee9] disabled:opacity-50"
          >
            Load 12-Dataset QA Suite
          </button>
        </div>
      </div>

      {/* Paste Markdown Transcript */}
      <section className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6">
        <div className="flex items-center gap-2 text-sm font-medium text-[#eceee9]">
          <CheckCircle2 className="h-4 w-4 text-[#aa88ff]" />
          Paste Markdown Transcript Directly
        </div>
        <textarea
          value={pasteInput}
          onChange={(e) => setPasteInput(e.target.value)}
          rows={5}
          placeholder={'### User\nExplain Fourier Transform.\n\n### Assistant\n$$F(\\omega) = \\int_{-\\infty}^{\\infty} f(t) e^{-i\\omega t}\\,dt$$'}
          className="mt-3 w-full rounded-md border border-[#2a2a2a] bg-[#000000] p-3 font-mono text-xs text-[#eceee9] placeholder:text-[#5c635c] focus:border-[#aa88ff] focus:outline-none"
        />
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={loading || !pasteInput.trim()}
            onClick={() => void handlePasteImport()}
            className="rounded-md bg-[#1f2428] px-4 py-2 text-xs font-medium text-[#aa88ff] hover:bg-[#272d32] disabled:opacity-40"
          >
            Parse &amp; Extract
          </button>
        </div>
      </section>
    </div>
  );
}
