import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  BookOpen,
  Code2,
  GitBranch,
  Italic,
  Link2,
  List,
  ListOrdered,
  MessageSquare,
  Pencil,
  Redo2,
  RotateCcw,
  Scissors,
  Sigma,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react';
import type { BookDocument, DocumentMode, ExtracterProject } from '../ucr/types';
import {
  reconstructBook,
  renameChapter,
  reorderChapters,
  toggleChapterPageBreak,
} from '../reconstruction/reconstructionEngine';
import {
  applyInlineFormat,
  commitHistory,
  createEditorHistory,
  createNewBlock,
  deleteBlockInSection,
  deleteSectionFromChapter,
  duplicateBlockInSection,
  insertBlockInSection,
  moveBlockInSection,
  redoHistory,
  undoHistory,
  updateBlockInSection,
  type EditorHistory,
  type NewBlockPreset,
} from '../reconstruction/bookEditor';
import { UcrBlockRenderer } from './renderers/UcrBlockRenderer';
import { EditableBlock } from './EditableBlock';

interface ReconstructionEditorProps {
  project: ExtracterProject;
  book: BookDocument;
  onUpdateBook: (book: BookDocument) => void;
  onContinueToExport: () => void;
}

const MODES: { id: DocumentMode; label: string; desc: string }[] = [
  { id: 'original_archive', label: 'Original Archive', desc: 'Exact message order' },
  { id: 'study_book', label: 'Study Book', desc: 'Chapters & sections' },
  { id: 'study_notes', label: 'Study Notes', desc: 'Compact summary + math' },
  { id: 'complete_archive', label: 'Complete Archive', desc: 'Branches & metadata' },
];

export function ReconstructionEditor({
  project,
  book,
  onUpdateBook,
  onContinueToExport,
}: ReconstructionEditorProps) {
  const [view, setView] = useState<'document' | 'conversation'>('document');
  const [editMode, setEditMode] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string>(book.chapters[0]?.id ?? '');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [history, setHistory] = useState<EditorHistory>(() => createEditorHistory(book));
  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync external book replacement (e.g., opening a different project)
  useEffect(() => {
    if (book.id !== history.present.id) {
      setHistory(createEditorHistory(book));
      setSelectedChapterId(book.chapters[0]?.id ?? '');
      setEditingBlockId(null);
    }
  }, [book, history.present.id]);

  const applyEdit = useCallback(
    (nextBook: BookDocument) => {
      setHistory((prev) => commitHistory(prev, nextBook));
      onUpdateBook(nextBook);
    },
    [onUpdateBook]
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      const next = undoHistory(prev);
      if (next !== prev) onUpdateBook(next.present);
      return next;
    });
  }, [onUpdateBook]);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      const next = redoHistory(prev);
      if (next !== prev) onUpdateBook(next.present);
      return next;
    });
  }, [onUpdateBook]);

  // Global keyboard shortcuts: Ctrl+Z (Undo), Ctrl+Shift+Z / Ctrl+Y (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (history.past.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (history.future.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, history.past.length, history.future.length]);

  const currentBook = history.present;

  const selectedChapter = useMemo(
    () => currentBook.chapters.find((c) => c.id === selectedChapterId) ?? currentBook.chapters[0],
    [currentBook.chapters, selectedChapterId]
  );

  const handleModeChange = (mode: DocumentMode) => {
    const next = reconstructBook(project, mode, {
      ...currentBook.settings,
      includeMetadata: mode === 'complete_archive',
      includeBranches: mode === 'complete_archive',
    });
    setHistory(createEditorHistory(next));
    onUpdateBook(next);
    setSelectedChapterId(next.chapters[0]?.id ?? '');
    setEditingBlockId(null);
  };

  const handleRestoreOriginal = () => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Restore this document from the untouched Original Source? All edits in this view will be replaced (Undo will remain available).')
    ) {
      return;
    }
    const restored = reconstructBook(project, currentBook.mode, currentBook.settings);
    applyEdit(restored);
    setSelectedChapterId(restored.chapters[0]?.id ?? '');
    setEditingBlockId(null);
  };

  const handleInsertPreset = (preset: NewBlockPreset) => {
    if (!selectedChapter) return;
    const targetSec = selectedChapter.sections[selectedChapter.sections.length - 1];
    if (!targetSec) return;
    const newBlock = createNewBlock(preset);
    applyEdit(
      insertBlockInSection(currentBook, selectedChapter.id, targetSec.id, newBlock)
    );
    setEditMode(true);
    setEditingBlockId(newBlock.id);
  };

  const handleInlineFormat = (kind: 'bold' | 'italic' | 'underline' | 'strike' | 'link' | 'inline_math') => {
    const ta = activeTextareaRef.current;
    if (!ta) {
      if (kind === 'inline_math') handleInsertPreset('math_inline');
      return;
    }
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    const { nextValue, nextCursor } = applyInlineFormat(ta.value, start, end, kind);
    // Trigger React controlled onChange cleanly
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    nativeSetter?.call(ta, nextValue);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    ta.setSelectionRange(nextCursor, nextCursor);
  };

  const allConversationMessages = useMemo(
    () =>
      project.conversations.flatMap((c) =>
        c.messages.map((m) => ({ convTitle: c.title, msg: m }))
      ),
    [project.conversations]
  );

  return (
    <div className="flex h-[calc(100vh-57px)] flex-col overflow-hidden">
      {/* Primary Mode & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262a2e] bg-[#111315] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => handleModeChange(m.id)}
              title={m.desc}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                currentBook.mode === m.id
                  ? 'bg-[#c6f135] text-[#0d0e0f]'
                  : 'border border-[#2a2e33] bg-[#171a1d] text-[#b7bdb7] hover:text-[#eceee9]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view === 'document' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditMode((v) => !v);
                  if (editMode) setEditingBlockId(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  editMode
                    ? 'bg-[#c6f135] text-[#0d0e0f]'
                    : 'border border-[#2e3338] bg-[#171a1d] text-[#eceee9] hover:border-[#c6f135]/60'
                }`}
              >
                <Pencil className="h-3.5 w-3.5" />
                {editMode ? 'Editing' : 'Edit'}
              </button>

              <div className="inline-flex items-center rounded-md border border-[#2a2e33] bg-[#0d0e0f] p-0.5">
                <button
                  type="button"
                  disabled={history.past.length === 0}
                  onClick={handleUndo}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  className="rounded px-2 py-1 text-[#eceee9] hover:bg-[#1f2327] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={history.future.length === 0}
                  onClick={handleRedo}
                  title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
                  aria-label="Redo"
                  className="rounded px-2 py-1 text-[#eceee9] hover:bg-[#1f2327] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleRestoreOriginal}
                title="Restore from immutable Original Source"
                className="inline-flex items-center gap-1 rounded-md border border-[#2a2e33] bg-[#171a1d] px-2.5 py-1.5 text-xs text-[#9aa09a] hover:text-[#eceee9]"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden lg:inline">Restore</span>
              </button>
            </>
          )}

          <div className="inline-flex rounded-md border border-[#2a2e33] bg-[#0d0e0f] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setView('conversation');
                setEditMode(false);
                setEditingBlockId(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 ${
                view === 'conversation' ? 'bg-[#1f2327] text-[#c6f135]' : 'text-[#8f968f]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Original
            </button>
            <button
              type="button"
              onClick={() => setView('document')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 ${
                view === 'document' ? 'bg-[#1f2327] text-[#c6f135]' : 'text-[#8f968f]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Document
            </button>
          </div>

          <button
            type="button"
            onClick={onContinueToExport}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#c6f135] px-3.5 py-1.5 text-xs font-semibold text-[#0d0e0f] hover:bg-[#d5f85a]"
          >
            Export Studio
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Compact Sticky Formatting & Block Insert Toolbar (Active in Edit Mode) */}
      {view === 'document' && editMode && (
        <div className="flex flex-wrap items-center gap-1 border-b border-[#262a2e] bg-[#141715] px-5 py-1.5 text-[11px]">
          <button type="button" onClick={() => handleInsertPreset('paragraph')} className="rounded px-2 py-1 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]">P</button>
          <button type="button" onClick={() => handleInsertPreset('h1')} className="rounded px-2 py-1 font-semibold text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]">H1</button>
          <button type="button" onClick={() => handleInsertPreset('h2')} className="rounded px-2 py-1 font-semibold text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]">H2</button>
          <button type="button" onClick={() => handleInsertPreset('h3')} className="rounded px-2 py-1 font-semibold text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]">H3</button>
          <span className="mx-1 h-4 w-px bg-[#2a2e33]" />
          <button type="button" title="Bold" onClick={() => handleInlineFormat('bold')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Bold className="h-3.5 w-3.5" /></button>
          <button type="button" title="Italic" onClick={() => handleInlineFormat('italic')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Italic className="h-3.5 w-3.5" /></button>
          <button type="button" title="Underline" onClick={() => handleInlineFormat('underline')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Underline className="h-3.5 w-3.5" /></button>
          <button type="button" title="Strikethrough" onClick={() => handleInlineFormat('strike')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Strikethrough className="h-3.5 w-3.5" /></button>
          <span className="mx-1 h-4 w-px bg-[#2a2e33]" />
          <button type="button" title="Bullet list" onClick={() => handleInsertPreset('bullet_list')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><List className="h-3.5 w-3.5" /></button>
          <button type="button" title="Numbered list" onClick={() => handleInsertPreset('numbered_list')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><ListOrdered className="h-3.5 w-3.5" /></button>
          <button type="button" title="Hyperlink" onClick={() => handleInlineFormat('link')} className="rounded p-1.5 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Link2 className="h-3.5 w-3.5" /></button>
          <span className="mx-1 h-4 w-px bg-[#2a2e33]" />
          <button type="button" title="Inline math" onClick={() => handleInlineFormat('inline_math')} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[#c6f135] hover:bg-[#1f2428]"><Sigma className="h-3 w-3" />Inline</button>
          <button type="button" title="Display math" onClick={() => handleInsertPreset('math_block')} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[#c6f135] hover:bg-[#1f2428]"><Sigma className="h-3 w-3" />Display</button>
          <button type="button" title="Code block" onClick={() => handleInsertPreset('code_block')} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[#c3c9c2] hover:bg-[#1f2428] hover:text-[#eceee9]"><Code2 className="h-3 w-3" />Code</button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Chapter Organizer */}
        <aside className="hidden w-72 shrink-0 flex-col border-r border-[#262a2e] bg-[#101214] md:flex">
          <div className="border-b border-[#202428] px-4 py-3 text-[11px] font-mono uppercase tracking-[0.14em] text-[#8f968f]">
            Chapters ({currentBook.chapters.length})
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
            {currentBook.chapters.map((ch, idx) => {
              const active = selectedChapter?.id === ch.id;
              return (
                <div
                  key={ch.id}
                  onClick={() => {
                    setSelectedChapterId(ch.id);
                    setView('document');
                  }}
                  className={`cursor-pointer rounded-lg border p-2.5 transition ${
                    active
                      ? 'border-[#c6f135]/50 bg-[#181c1a]'
                      : 'border-[#202428] bg-[#131517] hover:border-[#2e3338]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[11px] font-mono text-[#c6f135]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        title="Move up"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyEdit(reorderChapters(currentBook, idx, idx - 1));
                        }}
                        className="rounded p-0.5 text-[#7c837c] hover:text-[#eceee9]"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Move down"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyEdit(reorderChapters(currentBook, idx, idx + 1));
                        }}
                        className="rounded p-0.5 text-[#7c837c] hover:text-[#eceee9]"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Toggle page break"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyEdit(toggleChapterPageBreak(currentBook, ch.id));
                        }}
                        className={`rounded p-0.5 ${ch.pageBreakBefore ? 'text-[#c6f135]' : 'text-[#555c55]'}`}
                      >
                        <Scissors className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 line-clamp-2 text-xs font-medium text-[#eceee9]">{ch.title}</div>
                  <div className="mt-1 text-[10px] text-[#7c837c]">
                    {ch.sections.length} section(s) · {ch.origin.replace('_', ' ')}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Main Canvas */}
        <main className="flex-1 overflow-y-auto px-6 py-8 md:px-10">
          {view === 'conversation' ? (
            <div className="mx-auto max-w-3xl space-y-4">
              <div className="rounded-lg border border-[#262a2e] bg-[#131517] px-4 py-2 text-[11px] font-mono text-[#8f968f]">
                Immutable Original Source — edits made in Document mode never modify this view.
              </div>
              {allConversationMessages.slice(0, visibleLimit).map(({ convTitle, msg }) => (
                <article
                  key={msg.id}
                  className={`rounded-xl border p-5 ${
                    msg.role === 'user'
                      ? 'border-[#2e3338] bg-[#16191c]'
                      : 'border-[#22262a] bg-[#111315]'
                  }`}
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <span className={msg.role === 'user' ? 'text-[#c6f135]' : 'text-[#9aa09a]'}>
                      {msg.author} · #{msg.sequence}
                    </span>
                    <div className="flex items-center gap-2 text-[#6e756e]">
                      {!msg.isActiveBranch && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-300">
                          <GitBranch className="h-3 w-3" />
                          {msg.branchId}
                        </span>
                      )}
                      <span>{convTitle}</span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {msg.blocks.map((b) => (
                      <UcrBlockRenderer key={b.id} block={b} media={project.media} />
                    ))}
                  </div>
                </article>
              ))}
              {allConversationMessages.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 60)}
                  className="w-full rounded-lg border border-[#2a2e33] bg-[#141618] py-3 text-xs font-medium text-[#c6f135] hover:bg-[#1a1e22]"
                >
                  Load more messages ({allConversationMessages.length - visibleLimit} remaining)
                </button>
              )}
            </div>
          ) : selectedChapter ? (
            <div className="mx-auto max-w-3xl space-y-6">
              <div className="border-b border-[#262a2e] pb-4">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#c6f135]">
                  {editMode ? 'Active Editing Mode — Auto-Saved' : 'Editable Chapter Title'}
                </div>
                <input
                  type="text"
                  value={selectedChapter.title}
                  onChange={(e) => applyEdit(renameChapter(currentBook, selectedChapter.id, e.target.value))}
                  className="mt-1 w-full bg-transparent font-editorial text-3xl text-[#f4f5f0] focus:outline-none"
                />
                {selectedChapter.subtitle && (
                  <p className="mt-1 text-sm italic text-[#8f968f]">{selectedChapter.subtitle}</p>
                )}
              </div>

              {selectedChapter.sections.map((sec) => (
                <section key={sec.id} className="space-y-3 rounded-xl border border-[#202428] bg-[#111315] p-5">
                  <div className="flex items-center justify-between gap-2 border-b border-[#1d2125] pb-2">
                    <h2 className="text-base font-semibold text-[#eceee9]">{sec.title}</h2>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#6e756e]">
                        {sec.origin.replace('_', ' ')}
                      </span>
                      {editMode && (
                        <button
                          type="button"
                          title={`Delete entire message (${sec.title})`}
                          onClick={() => {
                            if (
                              typeof window !== 'undefined' &&
                              !window.confirm(`Delete entire "${sec.title}" block (${sec.blocks.length} item(s))? You can undo with Ctrl+Z.`)
                            ) {
                              return;
                            }
                            applyEdit(deleteSectionFromChapter(currentBook, selectedChapter.id, sec.id));
                            setEditingBlockId(null);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-300 hover:bg-red-500/20"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete message
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-3">
                    {sec.blocks.map((b) => (
                      <EditableBlock
                        key={b.id}
                        block={b}
                        media={project.media}
                        editMode={editMode}
                        isEditing={editingBlockId === b.id}
                        activeTextareaRef={activeTextareaRef}
                        onStartEdit={() => setEditingBlockId(b.id)}
                        onEndEdit={() => setEditingBlockId(null)}
                        onUpdate={(nextBlock) =>
                          applyEdit(
                            updateBlockInSection(
                              currentBook,
                              selectedChapter.id,
                              sec.id,
                              b.id,
                              () => nextBlock
                            )
                          )
                        }
                        onDelete={() => {
                          if (b.type === 'table' && b.table.rows.length > 5 && typeof window !== 'undefined') {
                            if (!window.confirm('Delete this table? You can still undo with Ctrl+Z.')) return;
                          }
                          applyEdit(deleteBlockInSection(currentBook, selectedChapter.id, sec.id, b.id));
                          if (editingBlockId === b.id) setEditingBlockId(null);
                        }}
                        onDuplicate={() =>
                          applyEdit(duplicateBlockInSection(currentBook, selectedChapter.id, sec.id, b.id))
                        }
                        onMoveUp={() =>
                          applyEdit(moveBlockInSection(currentBook, selectedChapter.id, sec.id, b.id, 'up'))
                        }
                        onMoveDown={() =>
                          applyEdit(moveBlockInSection(currentBook, selectedChapter.id, sec.id, b.id, 'down'))
                        }
                        onInsertBefore={() => {
                          const nb = createNewBlock('paragraph');
                          applyEdit(insertBlockInSection(currentBook, selectedChapter.id, sec.id, nb, b.id, 'before'));
                          setEditingBlockId(nb.id);
                        }}
                        onInsertAfter={() => {
                          const nb = createNewBlock('paragraph');
                          applyEdit(insertBlockInSection(currentBook, selectedChapter.id, sec.id, nb, b.id, 'after'));
                          setEditingBlockId(nb.id);
                        }}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="py-20 text-center text-sm text-[#8f968f]">No chapters available to display.</div>
          )}
        </main>
      </div>
    </div>
  );
}
