import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ContentBlock, TextRun } from '../ucr/types';
import { blockToPlainText } from '../ucr/helpers';
import { isSafeUrl, sanitizeFilename } from '../security/sanitize';
import {
  latexToReadableMath,
  sanitizeForWinAnsi,
  splitInlineMathSegments,
} from './latexToReadable';
import {
  fitDimensions,
  rasterizeMermaidToPng,
  rasterizeSvgStringToPng,
  renderEquationToPng,
  resolveImageForExport,
} from './exportMediaHelper';
import type { ExportContext, ExportResult, PdfExportOptions } from './types';

function pdfFormatFor(size: 'A4' | 'Letter' | 'A5'): string {
  if (size === 'Letter') return 'letter';
  if (size === 'A5') return 'a5';
  return 'a4';
}

interface PdfTextSegment {
  text: string;
  font: 'helvetica' | 'courier';
  style: 'normal' | 'bold' | 'italic' | 'bolditalic';
  colorRgb: [number, number, number];
  href?: string;
}

function buildSegmentsFromRuns(
  runs: TextRun[] | undefined,
  fallback: string,
  baseColor: [number, number, number] = [34, 36, 38],
  baseStyle: 'normal' | 'bold' | 'italic' | 'bolditalic' = 'normal'
): PdfTextSegment[] {
  const segments: PdfTextSegment[] = [];

  const pushProse = (
    raw: string,
    style: PdfTextSegment['style'],
    colorRgb: [number, number, number],
    href?: string
  ) => {
    const parts = splitInlineMathSegments(raw);
    for (const part of parts) {
      if (part.type === 'math') {
        const readable = latexToReadableMath(part.value, { winAnsiSafe: true, multiline: false });
        if (readable) {
          segments.push({
            text: readable,
            font: 'helvetica',
            style: 'italic',
            colorRgb: [22, 42, 74],
          });
        }
      } else {
        const clean = sanitizeForWinAnsi(part.value);
        if (clean) {
          segments.push({ text: clean, font: 'helvetica', style, colorRgb, href });
        }
      }
    }
  };

  if (!runs || runs.length === 0) {
    pushProse(fallback, baseStyle, baseColor);
    return segments;
  }

  for (const r of runs) {
    if (r.math) {
      const readable = latexToReadableMath(r.math, { winAnsiSafe: true, multiline: false });
      if (readable) {
        segments.push({
          text: readable,
          font: 'helvetica',
          style: 'italic',
          colorRgb: [22, 42, 74],
        });
      }
    } else if (r.code) {
      const clean = sanitizeForWinAnsi(r.text);
      if (clean) {
        segments.push({
          text: clean,
          font: 'courier',
          style: r.bold ? 'bold' : 'normal',
          colorRgb: [28, 34, 42],
        });
      }
    } else {
      const isBold = Boolean(r.bold) || baseStyle === 'bold' || baseStyle === 'bolditalic';
      const isItalic = Boolean(r.italic) || baseStyle === 'italic' || baseStyle === 'bolditalic';
      const style: PdfTextSegment['style'] =
        isBold && isItalic ? 'bolditalic' : isBold ? 'bold' : isItalic ? 'italic' : 'normal';
      const href = r.href && isSafeUrl(r.href) ? r.href : undefined;
      pushProse(r.text, style, href ? [29, 78, 216] : baseColor, href);
    }
  }

  return segments;
}

function runsToPlainCleanText(runs: TextRun[] | undefined, fallback: string): string {
  return buildSegmentsFromRuns(runs, fallback).map((s) => s.text).join('');
}

/**
 * Generates a real downloadable binary PDF using jsPDF + jspdf-autotable.
 * Renders clean, readable mathematical notation without requiring KaTeX,
 * embeds actual PNG/JPEG images (converting SVG/WebP/Mermaid in browsers),
 * preserves aspect ratios, and keeps all text WinAnsi-safe so ordinary PDF
 * viewers display zero broken glyphs or raw markup artifacts.
 */
export async function exportPdf(
  ctx: ExportContext,
  options: PdfExportOptions = {}
): Promise<ExportResult> {
  const { book, media } = ctx;
  const pageSize = options.pageSize ?? book.settings.pageSize ?? 'A4';
  const margin = options.marginMm ?? 18;
  const includeCover = options.includeCoverPage ?? book.settings.includeCoverPage;
  const includeToc = options.includeToc ?? book.settings.includeToc;
  const includePageNumbers = options.includePageNumbers ?? book.settings.includePageNumbers;
  const includeHeadersFooters = options.includeHeadersFooters ?? book.settings.includeHeadersFooters;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: pdfFormatFor(pageSize),
  });

  doc.setProperties({
    title: sanitizeForWinAnsi(book.settings.title),
    subject: sanitizeForWinAnsi(book.settings.subject),
    author: sanitizeForWinAnsi(book.settings.author),
    creator: 'EXTRACTER',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxWidth = pageWidth - margin * 2;
  const topY = margin + (includeHeadersFooters ? 6 : 0);
  const bottomLimit = pageHeight - margin - (includeHeadersFooters || includePageNumbers ? 8 : 0);

  let y = topY;
  let embeddedAssets = 0;
  const warnings: string[] = [];
  const textCollector: string[] = [];

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = topY;
    }
  };

  const writeWrappedText = (
    text: string,
    fontSize: number,
    style: 'normal' | 'bold' | 'italic' | 'bolditalic' = 'normal',
    font: 'helvetica' | 'courier' = 'helvetica',
    lineHeightMm = 5,
    colorRgb: [number, number, number] = [24, 25, 26],
    indentMm = 0
  ) => {
    const safeText = sanitizeForWinAnsi(text);
    doc.setFont(font, style);
    doc.setFontSize(fontSize);
    doc.setTextColor(...colorRgb);
    const lines = doc.splitTextToSize(safeText, maxWidth - indentMm) as string[];
    for (const line of lines) {
      ensureSpace(lineHeightMm);
      doc.text(line, margin + indentMm, y);
      y += lineHeightMm;
    }
    textCollector.push(safeText);
  };

  /**
   * Renders rich inline segments (bold, italic, monospace, hyperlinks, inline math)
   * with proper word wrapping across lines and page boundaries.
   */
  const writeRichSegments = (
    segments: PdfTextSegment[],
    fontSize: number,
    lineHeightMm: number,
    indentMm = 0,
    leftBorder?: [number, number, number]
  ) => {
    const startX = margin + indentMm;
    const availW = maxWidth - indentMm;
    let cursorX = startX;
    let lineStartY = y;

    const flushLineBreak = () => {
      if (leftBorder) {
        doc.setDrawColor(...leftBorder);
        doc.setLineWidth(0.8);
        doc.line(margin + 1, lineStartY - lineHeightMm * 0.75, margin + 1, y + lineHeightMm * 0.35);
      }
      y += lineHeightMm;
      ensureSpace(lineHeightMm);
      cursorX = startX;
      lineStartY = y;
    };

    const drawChunk = (chunk: string, seg: PdfTextSegment) => {
      if (!chunk) return;
      doc.setFont(seg.font, seg.style);
      doc.setFontSize(fontSize);
      const w = doc.getTextWidth(chunk);
      if (cursorX > startX && cursorX + w > startX + availW) {
        // Trim leading space at wrapped line boundary
        const trimmed = chunk.replace(/^\s+/, '');
        flushLineBreak();
        if (!trimmed) return;
        const tw = doc.getTextWidth(trimmed);
        doc.setTextColor(...seg.colorRgb);
        if (seg.href) {
          doc.textWithLink(trimmed, cursorX, y, { url: seg.href });
        } else {
          doc.text(trimmed, cursorX, y);
        }
        cursorX += tw;
        return;
      }
      doc.setTextColor(...seg.colorRgb);
      if (seg.href) {
        doc.textWithLink(chunk, cursorX, y, { url: seg.href });
      } else {
        doc.text(chunk, cursorX, y);
      }
      cursorX += w;
    };

    for (const seg of segments) {
      const paragraphs = seg.text.split('\n');
      paragraphs.forEach((para, pIdx) => {
        if (pIdx > 0) flushLineBreak();
        if (!para) return;
        // Split into words keeping trailing spaces
        const tokens = para.match(/\S+\s*|\s+/g) ?? [para];
        for (const token of tokens) {
          doc.setFont(seg.font, seg.style);
          doc.setFontSize(fontSize);
          const tokenW = doc.getTextWidth(token);
          if (tokenW <= availW) {
            drawChunk(token, seg);
          } else {
            // Very long unbroken token (e.g., URL or identifier) -> wrap by character slices
            const wrapped = doc.splitTextToSize(token, availW) as string[];
            for (const wLine of wrapped) {
              if (cursorX > startX) flushLineBreak();
              drawChunk(wLine, seg);
            }
          }
        }
      });
    }

    if (leftBorder) {
      doc.setDrawColor(...leftBorder);
      doc.setLineWidth(0.8);
      doc.line(margin + 1, lineStartY - lineHeightMm * 0.75, margin + 1, y + lineHeightMm * 0.35);
    }
    y += lineHeightMm;
    textCollector.push(segments.map((s) => s.text).join(''));
  };

  const embedRasterImage = (
    dataUrl: string,
    mimeType: 'image/png' | 'image/jpeg',
    naturalW: number,
    naturalH: number,
    caption?: string,
    maxHeightMm = 115
  ) => {
    const fitted = fitDimensions(naturalW, naturalH, maxWidth, maxHeightMm);
    const captionH = caption ? 7 : 0;
    ensureSpace(fitted.height + captionH + 4);
    const x = margin + (maxWidth - fitted.width) / 2;
    doc.addImage(dataUrl, mimeType === 'image/png' ? 'PNG' : 'JPEG', x, y, fitted.width, fitted.height);
    y += fitted.height + 3;
    if (caption) {
      writeWrappedText(caption, 8.2, 'italic', 'helvetica', 4, [96, 102, 110]);
    }
    y += 2.5;
    embeddedAssets += 1;
  };

  const renderPlaceholderBox = (title: string, details: string[], borderRgb: [number, number, number]) => {
    const safeLines: string[] = [];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const d of details) {
      const clean = sanitizeForWinAnsi(d);
      if (!clean) continue;
      const wrapped = doc.splitTextToSize(clean, maxWidth - 8) as string[];
      safeLines.push(...wrapped);
    }
    const boxH = Math.max(10, 6 + safeLines.length * 4.2 + 3);
    ensureSpace(boxH + 3);
    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y - 3, maxWidth, boxH, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...borderRgb);
    doc.text(sanitizeForWinAnsi(title), margin + 4, y + 1.5);
    let cy = y + 5.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(65, 70, 78);
    for (const line of safeLines) {
      doc.text(line, margin + 4, cy);
      cy += 4.2;
    }
    textCollector.push(`${title} ${details.join(' ')}`);
    y += boxH + 2.5;
  };

  // Cover page
  if (includeCover) {
    doc.setFillColor(14, 15, 16);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');
    doc.setFillColor(170, 136, 255);
    doc.rect(margin, 58, 26, 2.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(26);
    doc.setTextColor(236, 238, 233);
    const titleLines = doc.splitTextToSize(sanitizeForWinAnsi(book.settings.title), maxWidth) as string[];
    let ty = 74;
    for (const l of titleLines) {
      doc.text(l, margin, ty);
      ty += 11;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(13);
    doc.setTextColor(175, 182, 175);
    const subLines = doc.splitTextToSize(sanitizeForWinAnsi(book.settings.subtitle), maxWidth) as string[];
    let sy = ty + 6;
    for (const sl of subLines) {
      doc.text(sl, margin, sy);
      sy += 6;
    }

    doc.setFontSize(10);
    doc.setTextColor(130, 138, 130);
    doc.text(sanitizeForWinAnsi(book.settings.subject), margin, pageHeight - 40);
    doc.text(
      sanitizeForWinAnsi(`Published by ${book.settings.author} · ${new Date(book.generatedAt).toLocaleDateString()}`),
      margin,
      pageHeight - 33
    );
    doc.addPage();
    y = topY;
  }

  // Reserve TOC page if enabled
  const tocPageNum = includeToc ? doc.getNumberOfPages() : -1;
  if (includeToc && book.chapters.length > 0) {
    doc.addPage();
    y = topY;
  }

  const tocEntries: { title: string; level: number; page: number }[] = [];

  const renderEquationBlock = async (latex: string) => {
    const cleanReadable = latexToReadableMath(latex, { winAnsiSafe: true });
    // In real browsers, Canvas 2D renders full Unicode math typography (α, β, ∫, ∑, √, ≤, →, ⇌)
    const eqPng = await renderEquationToPng(latex, 660);
    if (eqPng) {
      const mmPerPx = 0.23;
      const naturalW = eqPng.width * mmPerPx;
      const naturalH = eqPng.height * mmPerPx;
      const fitted = fitDimensions(naturalW, naturalH, maxWidth, 90);
      ensureSpace(fitted.height + 5);
      const x = margin + (maxWidth - fitted.width) / 2;
      doc.addImage(eqPng.dataUrl, 'PNG', x, y - 1, fitted.width, fitted.height);
      y += fitted.height + 3.5;
      textCollector.push(cleanReadable);
      return;
    }

    // Fallback (Node/jsdom or canvas unavailable): clean WinAnsi-safe readable equation box
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.8);
    const mathLines = doc.splitTextToSize(cleanReadable || latex, maxWidth - 10) as string[];
    const boxH = Math.max(10, mathLines.length * 4.8 + 5.5);
    ensureSpace(boxH + 3);
    doc.setFillColor(246, 247, 249);
    doc.setDrawColor(210, 214, 222);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y - 3, maxWidth, boxH, 1.5, 1.5, 'FD');
    doc.setTextColor(24, 28, 36);
    let my = y + 1.8;
    for (const ml of mathLines) {
      doc.text(ml, margin + maxWidth / 2, my, { align: 'center' });
      my += 4.8;
    }
    textCollector.push(cleanReadable);
    y += boxH + 3;
  };

  const renderBlock = async (block: ContentBlock) => {
    switch (block.type) {
      case 'heading': {
        ensureSpace(12);
        y += 3;
        const size = block.level === 1 ? 16 : block.level === 2 ? 13 : 11;
        const segs = buildSegmentsFromRuns(block.runs, block.text, [15, 16, 17], 'bold');
        writeRichSegments(segs, size, size * 0.45);
        y += 1.5;
        break;
      }
      case 'plain_text':
      case 'paragraph':
      case 'formatted_text': {
        const segs = buildSegmentsFromRuns(
          block.type === 'plain_text' ? undefined : block.runs,
          block.text,
          [34, 36, 38]
        );
        writeRichSegments(segs, 10, 4.9);
        y += 2;
        break;
      }
      case 'ordered_list':
      case 'unordered_list':
      case 'nested_list': {
        const renderList = (items: typeof block.list.items, ordered: boolean, depth: number) => {
          items.forEach((item, idx) => {
            const prefix = ordered ? `${idx + 1}. ` : '• ';
            const segs: PdfTextSegment[] = [
              { text: prefix, font: 'helvetica', style: 'bold', colorRgb: [34, 36, 38] },
              ...buildSegmentsFromRuns(item.runs, item.text, [34, 36, 38]),
            ];
            writeRichSegments(segs, 9.8, 4.7, depth * 5 + 3);
            if (item.children) {
              item.children.forEach((c) => renderList(c.items, c.ordered, depth + 1));
            }
          });
        };
        renderList(block.list.items, block.list.ordered, 0);
        y += 2;
        break;
      }
      case 'blockquote': {
        ensureSpace(8);
        const segs = buildSegmentsFromRuns(block.runs, block.text, [78, 84, 92], 'italic');
        writeRichSegments(segs, 9.6, 4.7, 5, [170, 136, 255]);
        y += 2;
        break;
      }
      case 'hyperlink': {
        ensureSpace(6);
        const safeText = sanitizeForWinAnsi(block.text);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.8);
        doc.setTextColor(29, 78, 216);
        if (isSafeUrl(block.url)) {
          doc.textWithLink(safeText, margin, y, { url: block.url });
        } else {
          doc.text(`${safeText} (${sanitizeForWinAnsi(block.url)})`, margin, y);
        }
        textCollector.push(safeText);
        y += 5.5;
        break;
      }
      case 'math_block':
      case 'matrix':
      case 'aligned_equations':
      case 'chemical_equation': {
        await renderEquationBlock(block.latex);
        break;
      }
      case 'math_inline': {
        const readable = latexToReadableMath(block.latex, { winAnsiSafe: true, multiline: false });
        writeWrappedText(readable, 9.6, 'italic', 'helvetica', 4.6, [22, 42, 74]);
        break;
      }
      case 'code_block':
      case 'terminal_output':
      case 'json_block': {
        const text =
          block.type === 'code_block'
            ? block.code
            : block.type === 'json_block'
              ? block.json
              : `${block.command ? `$ ${block.command}\n` : ''}${block.output}`;
        const label =
          block.type === 'code_block' ? block.language || 'code' : block.type === 'json_block' ? 'json' : 'terminal';
        ensureSpace(10);
        writeWrappedText(label.toUpperCase(), 7.5, 'bold', 'courier', 4, [90, 96, 104]);
        doc.setFont('courier', 'normal');
        doc.setFontSize(8.2);
        const rawLines = sanitizeForWinAnsi(text).split('\n');
        for (const rawLine of rawLines) {
          const wrapped = rawLine.length > 0 ? (doc.splitTextToSize(rawLine, maxWidth - 6) as string[]) : [' '];
          for (const cl of wrapped) {
            ensureSpace(4.1);
            doc.setFillColor(242, 244, 246);
            doc.rect(margin, y - 3.1, maxWidth, 4.1, 'F');
            doc.setDrawColor(160, 166, 175);
            doc.setLineWidth(0.4);
            doc.line(margin, y - 3.1, margin, y + 1.0);
            doc.setTextColor(28, 30, 32);
            doc.text(cl, margin + 3, y);
            y += 4.1;
          }
        }
        textCollector.push(sanitizeForWinAnsi(text));
        y += 5;
        break;
      }
      case 'table': {
        ensureSpace(16);
        const head = [block.table.headers.map((h) => runsToPlainCleanText(h.runs, h.text))];
        const body = block.table.rows.map((row) => row.map((c) => runsToPlainCleanText(c.runs, c.text)));
        autoTable(doc, {
          startY: y,
          margin: { left: margin, right: margin },
          showHead: 'everyPage',
          head,
          body,
          styles: { fontSize: 8.5, cellPadding: 2.2, overflow: 'linebreak', font: 'helvetica' },
          headStyles: { fillColor: [24, 26, 28], textColor: [236, 238, 233] },
          alternateRowStyles: { fillColor: [247, 248, 250] },
        });
        const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY;
        y = (finalY ?? y + 14) + 5;
        textCollector.push(head[0].join(' | '), ...body.map((r) => r.join(' | ')));
        break;
      }
      case 'image': {
        const resolved = await resolveImageForExport(block, media);
        if (resolved) {
          if (resolved.convertedFrom) {
            warnings.push(`Image "${block.originalFilename || block.alt}" converted from ${resolved.convertedFrom} to PNG for PDF.`);
          }
          try {
            embedRasterImage(
              resolved.dataUrl,
              resolved.mimeType,
              resolved.width,
              resolved.height,
              block.caption || block.alt
            );
            break;
          } catch {
            // fall through to honest placeholder
          }
        }
        warnings.push(`Image "${block.originalFilename || block.alt}" rendered as placeholder in PDF.`);
        const details: string[] = [block.alt];
        if (block.originalFilename && block.originalFilename !== block.alt) details.push(`File: ${block.originalFilename}`);
        if (block.originalUrl) details.push(`Original reference: ${block.originalUrl}`);
        renderPlaceholderBox(
          block.status === 'missing' || block.status === 'broken' ? 'Missing Image' : 'Image Placeholder',
          details,
          [180, 60, 60]
        );
        break;
      }
      case 'image_caption':
        writeWrappedText(block.text, 8.2, 'italic', 'helvetica', 4, [96, 102, 110]);
        break;
      case 'warning_box':
        renderPlaceholderBox(
          block.title || 'Warning',
          [runsToPlainCleanText(block.runs, block.text)],
          [180, 90, 10]
        );
        break;
      case 'info_callout':
        renderPlaceholderBox(
          block.title || 'Note',
          [runsToPlainCleanText(block.runs, block.text)],
          [60, 98, 28]
        );
        break;
      case 'svg_diagram': {
        const png = await rasterizeSvgStringToPng(block.svg, 2);
        if (png) {
          embedRasterImage(png.dataUrl, 'image/png', png.width, png.height, block.caption || 'SVG Diagram', 100);
          break;
        }
        warnings.push('SVG diagram rendered as structured placeholder in PDF (rasterization requires browser canvas).');
        renderPlaceholderBox(
          `Diagram: ${block.caption || 'SVG Diagram'}`,
          [block.svg.slice(0, 600)],
          [20, 100, 70]
        );
        break;
      }
      case 'mermaid_diagram':
      case 'flowchart': {
        const png = await rasterizeMermaidToPng(block.code);
        if (png) {
          embedRasterImage(png.dataUrl, 'image/png', png.width, png.height, block.caption || 'Diagram', 110);
          break;
        }
        renderPlaceholderBox(
          `Diagram: ${block.caption || block.type}`,
          [blockToPlainText(block).slice(0, 1000)],
          [20, 100, 70]
        );
        break;
      }
      case 'unknown':
        warnings.push(`Unsupported block "${block.originalType}" preserved as raw text in PDF.`);
        renderPlaceholderBox(
          `Unsupported: ${block.originalType}`,
          [block.fallbackText],
          [140, 80, 20]
        );
        break;
      default:
        writeWrappedText(blockToPlainText(block), 9.5, 'normal', 'helvetica', 4.6, [34, 36, 38]);
        y += 2;
        break;
    }
  };

  for (let cIdx = 0; cIdx < book.chapters.length; cIdx++) {
    const ch = book.chapters[cIdx];
    if (cIdx > 0 && ch.pageBreakBefore) {
      doc.addPage();
      y = topY;
    }
    tocEntries.push({ title: sanitizeForWinAnsi(ch.title), level: 1, page: doc.getNumberOfPages() });
    writeWrappedText(ch.title, 18, 'bold', 'helvetica', 8.2, [14, 15, 16]);
    doc.setDrawColor(170, 136, 255);
    doc.setLineWidth(0.7);
    doc.line(margin, y - 1.5, margin + 28, y - 1.5);
    y += 4;

    if (ch.subtitle) {
      writeWrappedText(ch.subtitle, 10, 'italic', 'helvetica', 4.8, [100, 106, 112]);
      y += 3;
    }

    for (const sec of ch.sections) {
      ensureSpace(12);
      tocEntries.push({ title: sanitizeForWinAnsi(sec.title), level: 2, page: doc.getNumberOfPages() });
      writeWrappedText(sec.title, 12.2, 'bold', 'helvetica', 6, [30, 34, 38]);
      y += 1.5;
      for (const block of sec.blocks) {
        await renderBlock(block);
      }
      y += 2.5;
    }
  }

  // Render Table of Contents back onto reserved page
  if (includeToc && tocPageNum > 0) {
    doc.setPage(tocPageNum);
    let ty = topY;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(14, 15, 16);
    doc.text('Table of Contents', margin, ty);
    ty += 10;

    for (const entry of tocEntries) {
      if (ty > bottomLimit) break;
      doc.setFont('helvetica', entry.level === 1 ? 'bold' : 'normal');
      doc.setFontSize(entry.level === 1 ? 10.2 : 9.2);
      doc.setTextColor(entry.level === 1 ? 20 : 82, entry.level === 1 ? 22 : 88, entry.level === 1 ? 24 : 92);
      const indent = entry.level === 1 ? 0 : 6;
      const truncated = entry.title.length > 68 ? entry.title.slice(0, 65) + '...' : entry.title;
      doc.text(truncated, margin + indent, ty);
      doc.text(String(entry.page), pageWidth - margin, ty, { align: 'right' });
      ty += entry.level === 1 ? 6 : 5;
    }
  }

  // Stamp headers & footers on all content pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    if (includeCover && p === 1) continue;
    doc.setPage(p);
    if (includeHeadersFooters) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(125, 132, 138);
      doc.text(sanitizeForWinAnsi(book.settings.headerText).slice(0, 72), margin, margin - 3);
      doc.text(sanitizeForWinAnsi(book.settings.footerText).slice(0, 72), margin, pageHeight - margin + 5);
    }
    if (includePageNumbers) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(125, 132, 138);
      doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - margin + 5, { align: 'right' });
    }
  }

  const blob = doc.output('blob');
  const baseName = sanitizeFilename(book.settings.title || 'extracter-book').replace(/\s+/g, '-');
  return {
    format: 'pdf',
    filename: `${baseName}.pdf`,
    mimeType: 'application/pdf',
    blob,
    sizeBytes: blob.size,
    textPreview: textCollector.join('\n'),
    assetCount: embeddedAssets,
    warnings,
  };
}
