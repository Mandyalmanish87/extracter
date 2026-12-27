import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ContentBlock, MediaAsset } from '../ucr/types';
import { parseInlineRuns } from '../parsers/markdownToUcr';
import { blockToPlainText, makeId } from '../ucr/helpers';
import { UcrBlockRenderer } from './renderers/UcrBlockRenderer';

interface EditableBlockProps {
  block: ContentBlock;
  media: Record<string, MediaAsset>;
  editMode: boolean;
  isEditing: boolean;
  onStartEdit: () => void;
  onEndEdit: () => void;
  onUpdate: (next: ContentBlock) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onInsertBefore: () => void;
  onInsertAfter: () => void;
  activeTextareaRef: React.MutableRefObject<HTMLTextAreaElement | null>;
}

export function EditableBlock({
  block,
  media,
  editMode,
  isEditing,
  onStartEdit,
  onEndEdit,
  onUpdate,
  onDelete,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onInsertBefore,
  onInsertAfter,
  activeTextareaRef,
}: EditableBlockProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const [draftText, setDraftText] = useState('');

  useEffect(() => {
    if (!isEditing) return;
    if (block.type === 'code_block') {
      setDraftText(block.code);
    } else if (block.type === 'terminal_output') {
      setDraftText(block.output);
    } else if (block.type === 'json_block') {
      setDraftText(block.json);
    } else if (
      block.type === 'math_inline' ||
      block.type === 'math_block' ||
      block.type === 'matrix' ||
      block.type === 'aligned_equations' ||
      block.type === 'chemical_equation'
    ) {
      setDraftText(block.latex);
    } else if (
      block.type === 'ordered_list' ||
      block.type === 'unordered_list' ||
      block.type === 'nested_list'
    ) {
      setDraftText(block.list.items.map((i) => i.text).join('\n'));
    } else if (
      block.type === 'paragraph' ||
      block.type === 'heading' ||
      block.type === 'plain_text' ||
      block.type === 'blockquote' ||
      block.type === 'warning_box' ||
      block.type === 'info_callout' ||
      block.type === 'footnote' ||
      block.type === 'formatted_text'
    ) {
      setDraftText(block.text);
    } else {
      setDraftText(blockToPlainText(block));
    }
    setTimeout(() => {
      if (localRef.current) {
        localRef.current.focus();
        activeTextareaRef.current = localRef.current;
      }
    }, 0);
  }, [isEditing, block, activeTextareaRef]);

  const commitDraft = (textVal: string) => {
    switch (block.type) {
      case 'paragraph':
      case 'formatted_text':
      case 'heading':
      case 'blockquote':
      case 'warning_box':
      case 'info_callout':
      case 'footnote':
        onUpdate({ ...block, text: textVal, runs: parseInlineRuns(textVal) });
        break;
      case 'plain_text':
        onUpdate({ ...block, text: textVal });
        break;
      case 'code_block':
        onUpdate({ ...block, code: textVal });
        break;
      case 'terminal_output':
        onUpdate({ ...block, output: textVal });
        break;
      case 'json_block':
        onUpdate({ ...block, json: textVal });
        break;
      case 'math_inline':
      case 'math_block':
      case 'matrix':
      case 'aligned_equations':
      case 'chemical_equation':
        onUpdate({ ...block, latex: textVal });
        break;
      case 'ordered_list':
      case 'unordered_list':
      case 'nested_list': {
        const lines = textVal
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        onUpdate({
          ...block,
          list: {
            ...block.list,
            items: lines.map((line) => ({
              id: makeId('li'),
              text: line,
              runs: parseInlineRuns(line),
            })),
          },
        });
        break;
      }
      default:
        break;
    }
  };

  if (!editMode) {
    return <UcrBlockRenderer block={block} media={media} />;
  }

  return (
    <div
      className={`group relative rounded-md transition ${
        isEditing
          ? 'bg-[#171b18] ring-1 ring-[#c6f135]/60 p-2'
          : 'hover:bg-[#16191c]/70 px-1.5 py-0.5 -mx-1.5'
      }`}
    >
      {/* Hover Block-Level Controls */}
      {!isEditing && (
        <div className="pointer-events-none absolute -top-3 right-1 z-10 flex items-center gap-0.5 rounded border border-[#2c3136] bg-[#141618] px-1 py-0.5 opacity-0 shadow transition group-hover:pointer-events-auto group-hover:opacity-100">
          <button type="button" title="Edit block" onClick={onStartEdit} className="rounded p-1 text-[#c6f135] hover:bg-[#1f2428]">
            <Pencil className="h-3 w-3" />
          </button>
          <button type="button" title="Move up" onClick={onMoveUp} className="rounded p-1 text-[#9aa09a] hover:bg-[#1f2428] hover:text-[#eceee9]">
            <ArrowUp className="h-3 w-3" />
          </button>
          <button type="button" title="Move down" onClick={onMoveDown} className="rounded p-1 text-[#9aa09a] hover:bg-[#1f2428] hover:text-[#eceee9]">
            <ArrowDown className="h-3 w-3" />
          </button>
          <button type="button" title="Duplicate block" onClick={onDuplicate} className="rounded p-1 text-[#9aa09a] hover:bg-[#1f2428] hover:text-[#eceee9]">
            <Copy className="h-3 w-3" />
          </button>
          <button type="button" title="Insert block before" onClick={onInsertBefore} className="rounded p-1 text-[#9aa09a] hover:bg-[#1f2428] hover:text-[#c6f135]">
            <Plus className="h-3 w-3" />
          </button>
          <button type="button" title="Insert block after" onClick={onInsertAfter} className="rounded p-1 text-[#9aa09a] hover:bg-[#1f2428] hover:text-[#c6f135]">
            <Plus className="h-3 w-3" />
          </button>
          <button type="button" title="Delete block" onClick={onDelete} className="rounded p-1 text-[#9aa09a] hover:bg-[#2a1919] hover:text-red-400">
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Structured Table Editor */}
      {isEditing && block.type === 'table' ? (
        <div className="space-y-2">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  {block.table.headers.map((h, hIdx) => (
                    <th key={hIdx} className="border border-[#2c3136] bg-[#141618] p-1">
                      <input
                        type="text"
                        value={h.text}
                        onChange={(e) => {
                          const headers = block.table.headers.map((cell, i) =>
                            i === hIdx ? { ...cell, text: e.target.value, runs: parseInlineRuns(e.target.value) } : cell
                          );
                          onUpdate({ ...block, table: { ...block.table, headers } });
                        }}
                        className="w-full bg-transparent px-1 py-0.5 text-[#eceee9] focus:outline-none"
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.table.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="border border-[#262a2e] p-1">
                        <input
                          type="text"
                          value={cell.text}
                          onChange={(e) => {
                            const rows = block.table.rows.map((r, ri) =>
                              ri !== rIdx
                                ? r
                                : r.map((c, ci) =>
                                    ci === cIdx ? { ...c, text: e.target.value, runs: parseInlineRuns(e.target.value) } : c
                                  )
                            );
                            onUpdate({ ...block, table: { ...block.table, rows } });
                          }}
                          className="w-full bg-transparent px-1 py-0.5 text-[#d0d4ce] focus:outline-none"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                const emptyRow = block.table.headers.map(() => ({ text: '', runs: [] }));
                onUpdate({ ...block, table: { ...block.table, rows: [...block.table.rows, emptyRow] } });
              }}
              className="rounded border border-[#2c3136] bg-[#1a1d20] px-2.5 py-1 text-[11px] text-[#c3c9c2]"
            >
              + Add Row
            </button>
            <button
              type="button"
              onClick={onEndEdit}
              className="rounded bg-[#c6f135] px-3 py-1 text-[11px] font-semibold text-[#0d0e0f]"
            >
              Done
            </button>
          </div>
        </div>
      ) : isEditing ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8f968f]">
            <span>Editing {block.type.replace('_', ' ')}</span>
            {block.type === 'code_block' && (
              <input
                type="text"
                value={block.language}
                onChange={(e) => onUpdate({ ...block, language: e.target.value })}
                className="w-28 rounded border border-[#2c3136] bg-[#0d0e0f] px-1.5 py-0.5 text-[10px] text-[#c6f135]"
              />
            )}
          </div>
          <textarea
            ref={(el) => {
              localRef.current = el;
              activeTextareaRef.current = el;
            }}
            value={draftText}
            rows={Math.max(2, Math.min(14, draftText.split('\n').length + 1))}
            onChange={(e) => {
              setDraftText(e.target.value);
              commitDraft(e.target.value);
            }}
            onFocus={() => {
              activeTextareaRef.current = localRef.current;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onEndEdit();
            }}
            className="w-full resize-y rounded border border-[#2e3338] bg-[#0d0e0f] p-2.5 font-mono text-[13px] leading-relaxed text-[#eceee9] focus:border-[#c6f135] focus:outline-none"
          />
          {(block.type === 'math_block' ||
            block.type === 'math_inline' ||
            block.type === 'matrix' ||
            block.type === 'aligned_equations' ||
            block.type === 'chemical_equation') && (
            <div className="rounded border border-[#22262a] bg-[#0d0e0f] px-3 py-2">
              <UcrBlockRenderer block={{ ...block, latex: draftText }} media={media} />
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onEndEdit}
              className="rounded bg-[#c6f135] px-3 py-1 text-[11px] font-semibold text-[#0d0e0f]"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <div
          onClick={onStartEdit}
          title="Click to edit"
          className="cursor-text"
        >
          <UcrBlockRenderer block={block} media={media} />
        </div>
      )}
    </div>
  );
}
