import { useCallback, useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, ClipboardCheck, Download, FileUp, Home, X } from 'lucide-react';
import type { BookDocument, ExtracterProject } from './ucr/types';
import { listProjects, saveProject, deleteProject } from './storage/projectStorage';
import { reconstructBook } from './reconstruction/reconstructionEngine';
import {
  EXTENSION_ACK_TYPE,
  EXTENSION_PING_TYPE,
  EXTENSION_PONG_TYPE,
  chatGptExportAdapter,
  importExtensionPayload,
  isValidExtensionPayload,
  type ImportResult,
} from './importers';
import { buildAllSyntheticExportJson, type SyntheticDatasetEntry } from './datasets/syntheticDatasets';
import { Dashboard } from './components/Dashboard';
import { ImportScreen, type ExtensionConnectionState } from './components/ImportScreen';
import { ExtractionReportScreen } from './components/ExtractionReportScreen';
import { ReconstructionEditor } from './components/ReconstructionEditor';
import { ExportScreen } from './components/ExportScreen';
import { ParticleFluidCanvas } from './components/ParticleFluidCanvas';

type Screen = 'dashboard' | 'import' | 'report' | 'editor' | 'export';

interface ImportToast {
  kind: 'success' | 'error';
  text: string;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('dashboard');
  const [projects, setProjects] = useState<ExtracterProject[]>([]);
  const [activeProject, setActiveProject] = useState<ExtracterProject | null>(null);
  const [activeBook, setActiveBook] = useState<BookDocument | null>(null);
  const [extState, setExtState] = useState<ExtensionConnectionState>('checking');
  const [extVersion, setExtVersion] = useState<string | null>(null);
  const [toast, setToast] = useState<ImportToast | null>(null);

  useEffect(() => {
    void listProjects().then(setProjects);
  }, []);

  const persistAndSelect = useCallback(async (project: ExtracterProject, targetScreen: Screen) => {
    const book = project.activeBook ?? reconstructBook(project, 'original_archive');
    const updated: ExtracterProject = { ...project, activeBook: book };
    await saveProject(updated);
    setProjects(await listProjects());
    setActiveProject(updated);
    setActiveBook(book);
    setScreen(targetScreen);
  }, []);

  // GLOBAL Chrome Extension Bridge: listens on ALL screens (including Dashboard on newly opened tabs!)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.postMessage !== 'function') {
      setExtState('unsupported');
      return;
    }

    const expectedOrigin = window.location.origin;
    let receivedPong = false;

    const handler = async (event: MessageEvent) => {
      if (event.source !== window || event.origin !== expectedOrigin) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === EXTENSION_PONG_TYPE) {
        receivedPong = true;
        setExtState('connected');
        setExtVersion(typeof data.extensionVersion === 'string' ? data.extensionVersion : '1.0.0');
        return;
      }

      if (data.type !== 'EXTRACTER_CAPTURE_PAYLOAD') return;

      if (!isValidExtensionPayload(data)) {
        const msg = 'Rejected malformed Chrome extension capture payload.';
        setToast({ kind: 'error', text: msg });
        window.postMessage(
          { type: EXTENSION_ACK_TYPE, captureId: data.captureId, ok: false, error: msg },
          expectedOrigin
        );
        return;
      }

      try {
        const result = await importExtensionPayload(data);
        await persistAndSelect(result.project, 'report');
        setToast({
          kind: 'success',
          text: `Imported "${result.project.name}" (${result.project.report.totalMessages} messages) via Chrome Extension.`,
        });
        window.postMessage(
          {
            type: EXTENSION_ACK_TYPE,
            captureId: data.captureId,
            ok: true,
            title: result.project.name,
            totalMessages: result.project.report.totalMessages,
          },
          expectedOrigin
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Extension import failed.';
        // Do NOT show error banner for already-imported duplicate ACK replay
        if (/Duplicate capture ignored/i.test(errMsg)) {
          window.postMessage(
            { type: EXTENSION_ACK_TYPE, captureId: data.captureId, ok: true, duplicate: true },
            expectedOrigin
          );
          return;
        }
        setToast({ kind: 'error', text: errMsg });
        window.postMessage(
          { type: EXTENSION_ACK_TYPE, captureId: data.captureId, ok: false, error: errMsg },
          expectedOrigin
        );
      }
    };

    window.addEventListener('message', handler);
    window.postMessage({ type: EXTENSION_PING_TYPE }, expectedOrigin);

    const timer = window.setTimeout(() => {
      if (!receivedPong) setExtState('disconnected');
    }, 1000);

    return () => {
      window.removeEventListener('message', handler);
      window.clearTimeout(timer);
    };
  }, [persistAndSelect]);

  const handleImported = (result: ImportResult) => {
    void persistAndSelect(result.project, 'report');
  };

  const handleLoadSingleDataset = async (dataset: SyntheticDatasetEntry) => {
    const payload = JSON.stringify([dataset.buildExportJson()]);
    const result = await chatGptExportAdapter.importText!(
      payload,
      `${dataset.id}.json`,
      { projectName: dataset.title }
    );
    await persistAndSelect(result.project, 'report');
  };

  const handleLoadSyntheticSuite = async () => {
    const payload = JSON.stringify(buildAllSyntheticExportJson());
    const result = await chatGptExportAdapter.importText!(
      payload,
      'extracter-12-dataset-qa-suite.json',
      { projectName: 'EXTRACTER 12-Dataset QA Book' }
    );
    await persistAndSelect(result.project, 'report');
  };

  const handleUpdateBook = (nextBook: BookDocument) => {
    setActiveBook(nextBook);
    if (activeProject) {
      const updated = { ...activeProject, activeBook: nextBook };
      setActiveProject(updated);
      void saveProject(updated);
    }
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    const remaining = await listProjects();
    setProjects(remaining);
    if (activeProject?.id === id) {
      setActiveProject(null);
      setActiveBook(null);
      setScreen('dashboard');
    }
  };

  const navItems: { id: Screen; label: string; icon: React.ReactNode; requiresProject?: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <Home className="h-3.5 w-3.5" /> },
    { id: 'import', label: 'Import', icon: <FileUp className="h-3.5 w-3.5" /> },
    { id: 'report', label: 'Report', icon: <ClipboardCheck className="h-3.5 w-3.5" />, requiresProject: true },
    { id: 'editor', label: 'Reconstruct', icon: <BookOpen className="h-3.5 w-3.5" />, requiresProject: true },
    { id: 'export', label: 'Export', icon: <Download className="h-3.5 w-3.5" />, requiresProject: true },
  ];

  return (
    <div className="min-h-screen bg-black text-[#dddddd] font-mono">
      <ParticleFluidCanvas dimmed={screen !== 'dashboard'} />
      {/* Persistent Minimal Top Navigation */}
      <header className="sticky top-0 z-30 flex h-[57px] items-center justify-between border-b border-[#2a2a2a] bg-black/80 px-5 backdrop-blur">
        <button
          type="button"
          onClick={() => setScreen('dashboard')}
          className="flex cursor-pointer items-center gap-2.5 text-left"
        >
          <svg className="h-7 w-7 shrink-0" viewBox="0 0 40 40" fill="none" aria-hidden="true">
            <circle cx="20" cy="20" r="18.5" stroke="#ffffff" strokeWidth="1.6" />
            <polygon
              fill="#ffffff"
              points="20,6.5 22.8,13.3 29.5,10.5 26.7,17.2 33.5,20 26.7,22.8 29.5,29.5 22.8,26.7 20,33.5 17.2,26.7 10.5,29.5 13.3,22.8 6.5,20 13.3,17.2 10.5,10.5 17.2,13.3"
            />
          </svg>
          <span className="text-sm font-normal tracking-[0.14em] uppercase text-white">EXTRACTER</span>
        </button>

        <nav className="flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const disabled = item.requiresProject && !activeProject;
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => setScreen(item.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[11px] uppercase tracking-wider transition ${
                  active
                    ? 'bg-[#e6e6e6] text-black'
                    : disabled
                      ? 'cursor-not-allowed text-[#444444]'
                      : 'bg-[#1c1c1c] text-[#cfcfcf] hover:bg-[#2a2a2a] hover:text-white'
                }`}
              >
                {item.icon}
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden max-w-[180px] truncate text-right text-[11px] font-mono text-[#6f766f] lg:block">
          {activeProject ? activeProject.name : 'No active project'}
        </div>
      </header>

      {/* Visible Import Notification Toast */}
      {toast && (
        <div
          className={`mx-auto mt-3 flex max-w-4xl items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            toast.kind === 'success'
              ? 'border-[#c6f135]/40 bg-[#c6f135]/10 text-[#e6f6ad]'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {toast.text}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Screen Content (relative z-10 above particle cloud, normal scrolling) */}
      <div className="relative z-10">
      {screen === 'dashboard' && (
        <Dashboard
          projects={projects}
          onNewImport={() => setScreen('import')}
          onOpenProject={(p) => {
            setActiveProject(p);
            setActiveBook(p.activeBook ?? reconstructBook(p, 'original_archive'));
            setScreen('editor');
          }}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onImported={handleImported}
          onLoadSyntheticSuite={() => void handleLoadSyntheticSuite()}
          onLoadSingleDataset={(ds) => void handleLoadSingleDataset(ds)}
        />
      )}

      {screen === 'import' && (
        <ImportScreen
          extState={extState}
          extVersion={extVersion}
          onImported={handleImported}
          onLoadSyntheticSuite={() => void handleLoadSyntheticSuite()}
        />
      )}

      {screen === 'report' && activeProject && (
        <ExtractionReportScreen
          project={activeProject}
          onContinueToEditor={() => setScreen('editor')}
        />
      )}

      {screen === 'editor' && activeProject && activeBook && (
        <ReconstructionEditor
          project={activeProject}
          book={activeBook}
          onUpdateBook={handleUpdateBook}
          onContinueToExport={() => setScreen('export')}
        />
      )}

      {screen === 'export' && activeProject && activeBook && (
        <ExportScreen
          project={activeProject}
          book={activeBook}
          onUpdateBook={handleUpdateBook}
        />
      )}
      </div>
    </div>
  );
}
