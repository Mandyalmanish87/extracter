import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import hljs from 'highlight.js';
import mermaid from 'mermaid';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  FileWarning,
  ImageOff,
  Info,
  MapPin,
  Paperclip,
  Volume2,
  Video,
} from 'lucide-react';
import type { ContentBlock, ListNode, MediaAsset, TextRun } from '../../ucr/types';
import { isSafeUrl, sanitizeSvg } from '../../security/sanitize';

let mermaidInitialized = false;
function ensureMermaidInit() {
  if (mermaidInitialized) return;
  try {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'dark',
      securityLevel: 'strict',
    });
    mermaidInitialized = true;
  } catch {
    // ignore in restricted environments
  }
}

function MathSpan({ latex, display }: { latex: string; display?: boolean }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode: Boolean(display),
        throwOnError: false,
        strict: 'ignore',
      });
    } catch {
      return '';
    }
  }, [latex, display]);

  if (!html) {
    return <code className="rounded bg-[#1c1c1c] px-1.5 py-0.5 font-mono text-xs text-[#aa88ff]">{latex}</code>;
  }

  return (
    <span
      className={display ? 'block overflow-x-auto py-1 text-center' : 'inline-block align-middle'}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function InlineRuns({ runs, fallback = '' }: { runs?: TextRun[]; fallback?: string }) {
  if (!runs || runs.length === 0) return <>{fallback}</>;
  return (
    <>
      {runs.map((r, idx) => {
        if (r.math) {
          return <MathSpan key={idx} latex={r.math} />;
        }
        let content: React.ReactNode = r.text;
        if (r.code) {
          content = (
            <code className="rounded border border-[#2a2a2a] bg-[#1c1c1c] px-1.5 py-0.5 font-mono text-[0.86em] text-[#d4c2ff]">
              {content}
            </code>
          );
        }
        if (r.bold) content = <strong className="font-semibold text-[#f5f6f2]">{content}</strong>;
        if (r.italic) content = <em className="italic">{content}</em>;
        if (r.strikethrough) content = <del className="opacity-65">{content}</del>;
        if (r.footnoteId) {
          content = <sup className="ml-0.5 font-mono text-[10px] text-[#aa88ff]">[{r.footnoteId}]</sup>;
        }
        if (r.href && isSafeUrl(r.href)) {
          return (
            <a
              key={idx}
              href={r.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#aa88ff] underline decoration-[#aa88ff]/40 underline-offset-2 hover:decoration-[#aa88ff]"
            >
              {content}
            </a>
          );
        }
        return <span key={idx}>{content}</span>;
      })}
    </>
  );
}

function ListRenderer({ list, depth = 0 }: { list: ListNode; depth?: number }) {
  const Tag = list.ordered ? 'ol' : 'ul';
  return (
    <Tag
      className={`${list.ordered ? 'list-decimal' : 'list-disc'} space-y-1.5 ${
        depth === 0 ? 'pl-5' : 'mt-1.5 pl-5'
      } text-[14.5px] leading-relaxed text-[#dcdfd9]`}
    >
      {list.items.map((item) => (
        <li key={item.id}>
          <InlineRuns runs={item.runs} fallback={item.text} />
          {item.children?.map((child, idx) => (
            <ListRenderer key={idx} list={child} depth={depth + 1} />
          ))}
        </li>
      ))}
    </Tag>
  );
}

function HighlightedCode({ code, language, filename }: { code: string; language: string; filename?: string }) {
  const highlighted = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      return '';
    }
  }, [code, language]);

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[#2a2a2a] bg-[#101214]">
      <div className="flex items-center justify-between border-b border-[#2a2a2a] bg-[#16191c] px-3 py-1.5 text-[11px] font-mono uppercase tracking-wider text-[#8f968f]">
        <span className="flex items-center gap-1.5">
          <Code2 className="h-3.5 w-3.5 text-[#aa88ff]" />
          {language || 'text'}
          {filename ? <span className="normal-case text-[#c3c9c2]">· {filename}</span> : null}
        </span>
        <span>{code.split('\n').length} lines</span>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[12.5px] leading-relaxed font-mono">
        {highlighted ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code className="text-[#dcdfd9]">{code}</code>
        )}
      </pre>
    </div>
  );
}

function MermaidView({ code, caption }: { code: string; caption?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let active = true;
    ensureMermaidInit();
    const id = `mmd_${Math.random().toString(36).slice(2, 9)}`;
    mermaid
      .render(id, code)
      .then((res) => {
        if (active) {
          setSvg(sanitizeSvg(res.svg));
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Diagram render fallback');
      });
    return () => {
      active = false;
    };
  }, [code]);

  return (
    <figure className="my-3 rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[#8f968f]">
        <span>Mermaid Diagram</span>
        {caption ? <span className="normal-case text-[#c3c9c2]">{caption}</span> : null}
      </div>
      {svg && !error ? (
        <div
          ref={containerRef}
          className="flex justify-center overflow-x-auto [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <pre className="overflow-x-auto rounded bg-[#000000] p-3 font-mono text-xs text-[#c3c9c2]">
          <code>{code}</code>
        </pre>
      )}
    </figure>
  );
}

export function UcrBlockRenderer({
  block,
  media,
}: {
  block: ContentBlock;
  media: Record<string, MediaAsset>;
}) {
  const [expanded, setExpanded] = useState(false);

  switch (block.type) {
    case 'plain_text':
      return <p className="text-[14.5px] leading-relaxed text-[#dcdfd9] whitespace-pre-wrap">{block.text}</p>;

    case 'heading': {
      const cls =
        block.level === 1
          ? 'text-xl font-semibold text-[#f3f5f0] mt-5 mb-2 tracking-tight'
          : block.level === 2
            ? 'text-lg font-semibold text-[#eceee9] mt-4 mb-1.5 tracking-tight'
            : 'text-[15.5px] font-semibold text-[#e2e5df] mt-3 mb-1';
      return (
        <div className={cls}>
          <InlineRuns runs={block.runs} fallback={block.text} />
        </div>
      );
    }

    case 'paragraph':
    case 'formatted_text':
      return (
        <p className="text-[14.5px] leading-[1.7] text-[#dcdfd9]">
          <InlineRuns runs={block.runs} fallback={block.text} />
        </p>
      );

    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list':
      return <ListRenderer list={block.list} />;

    case 'blockquote':
      return (
        <blockquote className="my-2 border-l-2 border-[#aa88ff] bg-[#0a0a0a] px-4 py-2.5 text-[14px] italic text-[#bcc2bc]">
          <InlineRuns runs={block.runs} fallback={block.text} />
        </blockquote>
      );

    case 'hyperlink':
      return isSafeUrl(block.url) ? (
        <a
          href={block.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm text-[#aa88ff] underline underline-offset-2"
        >
          {block.text}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : (
        <span className="text-sm text-[#8f968f]">{block.text}</span>
      );

    case 'image': {
      const asset = block.assetId ? media[block.assetId] : undefined;
      const src = asset?.dataUrl || block.src;
      if (block.status === 'missing' || block.status === 'broken' || !src) {
        return (
          <div className="my-3 flex items-start gap-3 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/5 p-3 text-xs text-amber-200">
            <ImageOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-medium">Unavailable media preserved as placeholder</p>
              <p className="mt-0.5 text-amber-200/80">
                {block.originalFilename || block.alt}
                {block.originalUrl ? ` · ${block.originalUrl}` : ''}
              </p>
            </div>
          </div>
        );
      }
      return (
        <figure className="my-3 overflow-hidden rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-2">
          <img
            src={src}
            alt={block.alt}
            loading="lazy"
            className="mx-auto max-h-[420px] rounded object-contain"
          />
          {(block.caption || block.alt) && (
            <figcaption className="mt-2 text-center text-xs text-[#8f968f]">
              {block.caption || block.alt}
            </figcaption>
          )}
        </figure>
      );
    }

    case 'image_caption':
      return <p className="text-center text-xs italic text-[#8f968f]">{block.text}</p>;

    case 'attachment_ref':
      return (
        <div className="my-2 flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-3 py-2 text-xs text-[#c3c9c2]">
          <Paperclip className="h-3.5 w-3.5 text-[#aa88ff]" />
          <span className="font-mono">{block.filename}</span>
          <span className="ml-auto rounded bg-[#1c1c1c] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-[#8f968f]">
            {block.status}
          </span>
        </div>
      );

    case 'math_inline':
      return <MathSpan latex={block.latex} />;

    case 'math_block':
    case 'matrix':
    case 'aligned_equations':
    case 'chemical_equation':
      return (
        <div className="my-3 rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] px-4 py-3">
          <MathSpan latex={block.latex} display />
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#6f766f]">
            <span>{block.type.replace('_', ' ')}</span>
            <span className="max-w-[70%] truncate normal-case">{block.latex}</span>
          </div>
        </div>
      );

    case 'code_block':
      return <HighlightedCode code={block.code} language={block.language} filename={block.filename} />;

    case 'terminal_output':
      return (
        <HighlightedCode
          code={block.command ? `$ ${block.command}\n${block.output}` : block.output}
          language="bash"
          filename="terminal"
        />
      );

    case 'json_block':
      return <HighlightedCode code={block.json} language="json" />;

    case 'table':
      return (
        <div className="my-3 overflow-x-auto rounded-lg border border-[#2a2a2a]">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead className="bg-[#181b1e] text-[#eceee9]">
              <tr>
                {block.table.headers.map((h, i) => (
                  <th
                    key={i}
                    style={{ textAlign: h.align || 'left' }}
                    className="border-b border-[#2a2a2a] px-3 py-2 font-medium"
                  >
                    <InlineRuns runs={h.runs} fallback={h.text} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2a2a2a] bg-[#0a0a0a] text-[#d0d4ce]">
              {block.table.rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#16191c]">
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      style={{ textAlign: cell.align || 'left' }}
                      className="px-3 py-2 align-top"
                    >
                      <InlineRuns runs={cell.runs} fallback={cell.text} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case 'svg_diagram':
      return (
        <figure className="my-3 rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-3">
          <div
            className="flex justify-center overflow-x-auto [&_svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: sanitizeSvg(block.svg) }}
          />
          {block.caption && (
            <figcaption className="mt-2 text-center text-xs text-[#8f968f]">{block.caption}</figcaption>
          )}
        </figure>
      );

    case 'mermaid_diagram':
    case 'flowchart':
      return <MermaidView code={block.code} caption={block.caption} />;

    case 'footnote':
      return (
        <p className="text-xs text-[#98a098]">
          <sup className="mr-1 font-mono text-[#aa88ff]">[{block.label}]</sup>
          <InlineRuns runs={block.runs} fallback={block.text} />
        </p>
      );

    case 'citation':
      return (
        <div className="my-2 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-3 py-2 text-xs text-[#c3c9c2]">
          <span className="font-semibold text-[#eceee9]">{block.label}:</span> {block.text}{' '}
          {block.url && isSafeUrl(block.url) && (
            <a href={block.url} target="_blank" rel="noopener noreferrer" className="text-[#aa88ff] underline">
              Source
            </a>
          )}
        </div>
      );

    case 'warning_box':
      return (
        <div className="my-2 flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3.5 py-2.5 text-[13.5px] text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            {block.title && <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">{block.title}</div>}
            <p className="mt-0.5 whitespace-pre-wrap">{block.text}</p>
          </div>
        </div>
      );

    case 'info_callout':
      return (
        <div className="my-2 flex items-start gap-2.5 rounded-lg border border-[#aa88ff]/25 bg-[#aa88ff]/5 px-3.5 py-2.5 text-[13.5px] text-[#dce4c8]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#aa88ff]" />
          <div>
            {block.title && <div className="text-xs font-semibold uppercase tracking-wider text-[#aa88ff]">{block.title}</div>}
            <p className="mt-0.5 whitespace-pre-wrap">{block.text}</p>
          </div>
        </div>
      );

    case 'audio_ref':
      return (
        <div className="my-2 flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-3 py-2 text-xs text-[#c3c9c2]">
          <Volume2 className="h-3.5 w-3.5 text-[#aa88ff]" />
          <span className="font-mono">{block.filename}</span>
          <span className="ml-auto text-[#8f968f]">{block.status}</span>
        </div>
      );

    case 'video_ref':
      return (
        <div className="my-2 flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-3 py-2 text-xs text-[#c3c9c2]">
          <Video className="h-3.5 w-3.5 text-[#aa88ff]" />
          <span className="font-mono">{block.filename}</span>
          <span className="ml-auto text-[#8f968f]">{block.status}</span>
        </div>
      );

    case 'map_ref':
      return (
        <div className="my-2 flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-3 py-2 text-xs text-[#c3c9c2]">
          <MapPin className="h-3.5 w-3.5 text-[#aa88ff]" />
          <span>{block.label}</span>
        </div>
      );

    case 'expandable_section':
      return (
        <div className="my-2 rounded-lg border border-[#2a2a2a] bg-[#0a0a0a]">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[#eceee9]"
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {block.summary}
          </button>
          {expanded && (
            <div className="space-y-2 border-t border-[#2a2a2a] p-3">
              {block.blocks.map((b) => (
                <UcrBlockRenderer key={b.id} block={b} media={media} />
              ))}
            </div>
          )}
        </div>
      );

    case 'unknown':
      return (
        <div className="my-2 rounded-lg border border-amber-500/35 bg-amber-500/5 p-3 text-xs">
          <div className="flex items-center gap-2 font-mono font-medium text-amber-300">
            <FileWarning className="h-3.5 w-3.5" />
            Preserved Unknown Block: {block.originalType}
          </div>
          <pre className="mt-2 max-h-48 overflow-auto rounded bg-[#000000] p-2 font-mono text-[11px] text-[#d0d4ce]">
            {block.fallbackText}
          </pre>
        </div>
      );

    default:
      return (
        <p className="text-xs text-[#8f968f]">
          {block.type}: {JSON.stringify(block)}
        </p>
      );
  }
}
