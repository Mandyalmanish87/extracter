import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Math as DocxMath,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun as DocxTextRun,
  WidthType,
} from 'docx';
import type { ContentBlock, ListNode, TextRun } from '../ucr/types';
import { isSafeUrl, sanitizeFilename } from '../security/sanitize';
import { latexToOmmlMath } from './latexToOmml';
import { splitInlineMathSegments } from './latexToReadable';
import {
  fitDimensions,
  rasterizeMermaidToPng,
  rasterizeSvgStringToPng,
  resolveImageForExport,
} from './exportMediaHelper';
import type { DocxExportOptions, ExportContext, ExportResult } from './types';

function pageSizeTwips(size: 'A4' | 'Letter' | 'A5'): { width: number; height: number } {
  if (size === 'Letter') return { width: 12240, height: 15840 };
  if (size === 'A5') return { width: 8391, height: 11906 };
  return { width: 11906, height: 16838 }; // A4
}

function appendTextWithInlineMath(
  out: (DocxTextRun | ExternalHyperlink | DocxMath)[],
  text: string,
  style: { bold?: boolean; italics?: boolean; strike?: boolean; code?: boolean } = {}
) {
  if (!text) return;
  if (style.code) {
    out.push(
      new DocxTextRun({
        text,
        bold: style.bold,
        italics: style.italics,
        strike: style.strike,
        font: 'Consolas',
        shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' },
      })
    );
    return;
  }

  const segments = splitInlineMathSegments(text);
  for (const seg of segments) {
    if (seg.type === 'math') {
      out.push(latexToOmmlMath(seg.value));
    } else if (seg.value) {
      out.push(
        new DocxTextRun({
          text: seg.value,
          bold: style.bold,
          italics: style.italics,
          strike: style.strike,
          font: 'Calibri',
        })
      );
    }
  }
}

function runsToDocxChildren(
  runs: TextRun[] | undefined,
  fallback: string,
  defaultBold = false
): (DocxTextRun | ExternalHyperlink | DocxMath)[] {
  const children: (DocxTextRun | ExternalHyperlink | DocxMath)[] = [];
  if (!runs || runs.length === 0) {
    appendTextWithInlineMath(children, fallback, { bold: defaultBold });
    return children.length > 0 ? children : [new DocxTextRun({ text: fallback, font: 'Calibri', bold: defaultBold })];
  }
  for (const r of runs) {
    if (r.math) {
      children.push(latexToOmmlMath(r.math));
    } else if (r.href && isSafeUrl(r.href)) {
      children.push(
        new ExternalHyperlink({
          link: r.href,
          children: [
            new DocxTextRun({
              text: r.text,
              style: 'Hyperlink',
              color: '1D4ED8',
              underline: {},
              font: 'Calibri',
              bold: r.bold || defaultBold,
              italics: r.italic,
            }),
          ],
        })
      );
    } else {
      appendTextWithInlineMath(children, r.text, {
        bold: r.bold || defaultBold,
        italics: r.italic,
        strike: r.strikethrough,
        code: r.code,
      });
    }
  }
  return children.length > 0 ? children : [new DocxTextRun({ text: fallback, font: 'Calibri', bold: defaultBold })];
}

function listToDocxParagraphs(list: ListNode, level = 0): Paragraph[] {
  const out: Paragraph[] = [];
  for (let i = 0; i < list.items.length; i++) {
    const item = list.items[i];
    const bullet = list.ordered ? `${i + 1}. ` : '• ';
    out.push(
      new Paragraph({
        indent: { left: 360 + level * 360 },
        spacing: { after: 60 },
        children: [new DocxTextRun({ text: bullet, bold: true, font: 'Calibri' }), ...runsToDocxChildren(item.runs, item.text)],
      })
    );
    if (item.children) {
      for (const child of item.children) {
        out.push(...listToDocxParagraphs(child, level + 1));
      }
    }
  }
  return out;
}

function buildBoxParagraphs(
  title: string,
  body: string,
  borderColor: string,
  fill: string,
  runs?: TextRun[]
): Paragraph[] {
  const headerPara = new Paragraph({
    spacing: { before: 120, after: 40 },
    indent: { left: 160, right: 160 },
    border: { left: { style: BorderStyle.SINGLE, size: 18, color: borderColor, space: 8 } },
    shading: { type: ShadingType.CLEAR, fill },
    children: [new DocxTextRun({ text: title, bold: true, color: borderColor, font: 'Calibri' })],
  });

  if (runs && runs.length > 0) {
    return [
      headerPara,
      new Paragraph({
        spacing: { after: 80 },
        indent: { left: 160, right: 160 },
        border: { left: { style: BorderStyle.SINGLE, size: 18, color: borderColor, space: 8 } },
        shading: { type: ShadingType.CLEAR, fill },
        children: runsToDocxChildren(runs, body),
      }),
    ];
  }

  const lines = body.split('\n');
  return [
    headerPara,
    ...lines.map(
      (line) =>
        new Paragraph({
          spacing: { after: 60 },
          indent: { left: 160, right: 160 },
          border: { left: { style: BorderStyle.SINGLE, size: 18, color: borderColor, space: 8 } },
          shading: { type: ShadingType.CLEAR, fill },
          children: runsToDocxChildren(undefined, line),
        })
    ),
  ];
}

function buildImageParagraphs(
  bytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg',
  naturalW: number,
  naturalH: number,
  alt: string,
  caption?: string,
  maxW = 500,
  maxH = 600
): Paragraph[] {
  const { width, height } = fitDimensions(naturalW, naturalH, maxW, maxH);
  const out: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 60 },
      children: [
        new ImageRun({
          type: mimeType === 'image/png' ? 'png' : 'jpg',
          data: bytes,
          transformation: { width, height },
        }),
      ],
    }),
  ];
  const captionText = caption || alt;
  if (captionText) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [new DocxTextRun({ text: captionText, italics: true, color: '6B7280', size: 18, font: 'Calibri' })],
      })
    );
  }
  return out;
}

function headingLevelFor(lvl: number) {
  if (lvl <= 1) return HeadingLevel.HEADING_1;
  if (lvl === 2) return HeadingLevel.HEADING_2;
  if (lvl === 3) return HeadingLevel.HEADING_3;
  return HeadingLevel.HEADING_4;
}

async function blockToDocxElements(
  block: ContentBlock,
  media: ExportContext['media'],
  warnings: string[],
  textCollector: string[],
  embeddedCounter: { count: number }
): Promise<(Paragraph | Table)[]> {
  switch (block.type) {
    case 'plain_text':
      textCollector.push(block.text);
      return [
        new Paragraph({
          spacing: { after: 100 },
          children: runsToDocxChildren(undefined, block.text),
        }),
      ];
    case 'heading':
      textCollector.push(block.text);
      return [
        new Paragraph({
          heading: headingLevelFor(block.level),
          spacing: { before: 200, after: 80 },
          children: runsToDocxChildren(block.runs, block.text, true),
        }),
      ];
    case 'paragraph':
    case 'formatted_text':
      textCollector.push(block.text);
      return [
        new Paragraph({
          spacing: { after: 110, line: 276 },
          children: runsToDocxChildren(block.runs, block.text),
        }),
      ];
    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list':
      return listToDocxParagraphs(block.list);
    case 'blockquote':
      textCollector.push(block.text);
      return buildBoxParagraphs('Quote', block.text, '6B7280', 'F9FAFB', block.runs);
    case 'hyperlink':
      textCollector.push(`${block.text} ${block.url}`);
      return [
        new Paragraph({
          spacing: { after: 100 },
          children: isSafeUrl(block.url)
            ? [
                new ExternalHyperlink({
                  link: block.url,
                  children: [
                    new DocxTextRun({ text: block.text, color: '1D4ED8', underline: {}, font: 'Calibri' }),
                  ],
                }),
              ]
            : [new DocxTextRun({ text: `${block.text} (${block.url})`, font: 'Calibri' })],
        }),
      ];
    case 'image': {
      const resolved = await resolveImageForExport(block, media);
      if (resolved) {
        embeddedCounter.count += 1;
        textCollector.push(block.caption || block.alt);
        if (resolved.convertedFrom) {
          warnings.push(`Image "${block.originalFilename || block.alt}" converted from ${resolved.convertedFrom} to PNG for DOCX compatibility.`);
        }
        return buildImageParagraphs(
          resolved.bytes,
          resolved.mimeType,
          resolved.width,
          resolved.height,
          block.alt,
          block.caption
        );
      }
      warnings.push(`Image "${block.originalFilename || block.alt}" preserved as editable reference in DOCX.`);
      const detailParts = [block.alt];
      if (block.originalFilename && block.originalFilename !== block.alt) detailParts.push(`(${block.originalFilename})`);
      if (block.originalUrl) detailParts.push(`Original reference: ${block.originalUrl}`);
      return buildBoxParagraphs(
        block.status === 'missing' || block.status === 'broken' ? 'Missing Image' : 'Image Reference',
        detailParts.join('\n'),
        block.status === 'missing' || block.status === 'broken' ? 'DC2626' : '4B5563',
        'F9FAFB'
      );
    }
    case 'image_caption':
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new DocxTextRun({ text: block.text, italics: true, size: 18, color: '6B7280', font: 'Calibri' })],
        }),
      ];
    case 'attachment_ref':
      return buildBoxParagraphs('Attachment', `${block.filename} (${block.status})`, '4B5563', 'F3F4F6');
    case 'math_inline':
      textCollector.push(block.latex);
      return [
        new Paragraph({
          spacing: { after: 60 },
          children: [latexToOmmlMath(block.latex)],
        }),
      ];
    case 'math_block':
    case 'chemical_equation': {
      textCollector.push(block.latex);
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 120 },
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
          border: {
            top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          },
          children: [latexToOmmlMath(block.latex)],
        }),
      ];
    }
    case 'matrix': {
      textCollector.push(block.latex);
      // Keep \begin{bmatrix}...\end{bmatrix} intact so latexToOmmlMath emits a real OMML <m:m> matrix
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 120 },
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
          border: {
            top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          },
          children: [latexToOmmlMath(block.latex)],
        }),
      ];
    }
    case 'aligned_equations': {
      textCollector.push(block.latex);
      const rawLines = block.latex
        .replace(/\\begin\{(aligned|align\*?|eqnarray\*?|gather\*?|split)\}/g, '')
        .replace(/\\end\{(aligned|align\*?|eqnarray\*?|gather\*?|split)\}/g, '')
        .split('\\\\')
        .map((l) => l.replace(/&/g, ' ').trim())
        .filter(Boolean);
      const mathLines = rawLines.length > 0 ? rawLines : [block.latex];
      return mathLines.map(
        (line, idx) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: {
              before: idx === 0 ? 120 : 40,
              after: idx === mathLines.length - 1 ? 120 : 40,
            },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
            border: {
              top: idx === 0 ? { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' } : undefined,
              bottom:
                idx === mathLines.length - 1
                  ? { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
                  : undefined,
            },
            children: [latexToOmmlMath(line)],
          })
      );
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
      textCollector.push(text);
      return [
        new Paragraph({
          spacing: { before: 100, after: 20 },
          shading: { type: ShadingType.CLEAR, fill: 'E5E7EB' },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: '6B7280', space: 6 } },
          children: [new DocxTextRun({ text: label.toUpperCase(), bold: true, size: 16, font: 'Consolas' })],
        }),
        ...text.split('\n').map(
          (line) =>
            new Paragraph({
              spacing: { after: 0, line: 240 },
              shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' },
              border: { left: { style: BorderStyle.SINGLE, size: 12, color: '9CA3AF', space: 6 } },
              children: [new DocxTextRun({ text: line || ' ', font: 'Consolas', size: 18 })],
            })
        ),
        new Paragraph({ text: '', spacing: { after: 100 } }),
      ];
    }
    case 'table': {
      const colCount = Math.max(1, block.table.headers.length);
      const headerRow = new TableRow({
        tableHeader: true,
        children: block.table.headers.map(
          (h) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: 'E5E7EB' },
              width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  children: runsToDocxChildren(h.runs, h.text, true),
                }),
              ],
            })
        ),
      });
      const bodyRows = block.table.rows.map(
        (row) =>
          new TableRow({
            children: row.map(
              (c) =>
                new TableCell({
                  width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
                  children: [new Paragraph({ children: runsToDocxChildren(c.runs, c.text) })],
                })
            ),
          })
      );
      textCollector.push(
        block.table.headers.map((h) => h.text).join(' | '),
        ...block.table.rows.map((r) => r.map((c) => c.text).join(' | '))
      );
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [headerRow, ...bodyRows],
        }),
        new Paragraph({ text: '', spacing: { after: 100 } }),
      ];
    }
    case 'toc':
      return block.entries.map(
        (e) =>
          new Paragraph({
            indent: { left: (e.level - 1) * 280 },
            text: e.title,
          })
      );
    case 'footnote':
      return [
        new Paragraph({
          children: [
            new DocxTextRun({ text: `[${block.label}] `, bold: true, size: 18, font: 'Calibri' }),
            new DocxTextRun({ text: block.text, size: 18, font: 'Calibri' }),
          ],
        }),
      ];
    case 'citation': {
      textCollector.push(block.text);
      const out = buildBoxParagraphs(`Citation (${block.label})`, block.text, '2563EB', 'EFF6FF');
      if (block.url && isSafeUrl(block.url)) {
        out.push(
          new Paragraph({
            indent: { left: 160, right: 160 },
            spacing: { after: 80 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: '2563EB', space: 8 } },
            shading: { type: ShadingType.CLEAR, fill: 'EFF6FF' },
            children: [
              new ExternalHyperlink({
                link: block.url,
                children: [new DocxTextRun({ text: block.source || block.url, color: '1D4ED8', underline: {}, font: 'Calibri' })],
              }),
            ],
          })
        );
      }
      return out;
    }
    case 'svg_diagram': {
      const png = await rasterizeSvgStringToPng(block.svg, 2);
      if (png) {
        embeddedCounter.count += 1;
        textCollector.push(block.caption || 'SVG Diagram');
        return buildImageParagraphs(png.bytes, 'image/png', png.width, png.height, block.caption || 'SVG Diagram', block.caption);
      }
      warnings.push('SVG diagram source preserved in DOCX (raster embedding requires browser canvas).');
      return buildBoxParagraphs('SVG Diagram', block.caption || block.svg.slice(0, 400), '059669', 'ECFDF5');
    }
    case 'flowchart':
    case 'mermaid_diagram': {
      const png = await rasterizeMermaidToPng(block.code);
      if (png) {
        embeddedCounter.count += 1;
        textCollector.push(block.caption || block.code);
        return buildImageParagraphs(png.bytes, 'image/png', png.width, png.height, block.caption || 'Diagram', block.caption);
      }
      textCollector.push(block.code);
      return buildBoxParagraphs(
        block.caption ? `Mermaid Diagram: ${block.caption}` : 'Mermaid Diagram',
        block.code,
        '059669',
        'ECFDF5'
      );
    }
    case 'chart':
      return buildBoxParagraphs(`Chart: ${block.title || 'Visualization'}`, block.fallbackText, '0284C7', 'F0F9FF');
    case 'audio_ref':
      return buildBoxParagraphs('Audio Reference', `${block.filename} (${block.status})`, '4B5563', 'F3F4F6');
    case 'video_ref':
      return buildBoxParagraphs('Video Reference', `${block.filename} (${block.status})`, '4B5563', 'F3F4F6');
    case 'transcript':
      return buildBoxParagraphs(block.speaker || 'Transcript', block.text, '4B5563', 'F9FAFB');
    case 'warning_box':
      return buildBoxParagraphs(block.title || 'Warning', block.text, 'D97706', 'FFFBEB', block.runs);
    case 'info_callout':
      return buildBoxParagraphs(block.title || 'Note', block.text, '3F6212', 'F7FEE7', block.runs);
    case 'expandable_section': {
      const inner: (Paragraph | Table)[] = [
        new Paragraph({
          spacing: { before: 100, after: 40 },
          children: [new DocxTextRun({ text: block.summary, bold: true, font: 'Calibri' })],
        }),
      ];
      for (const b of block.blocks) {
        inner.push(...(await blockToDocxElements(b, media, warnings, textCollector, embeddedCounter)));
      }
      return inner;
    }
    case 'map_ref':
      return buildBoxParagraphs('Location', block.label, '2563EB', 'EFF6FF');
    case 'unknown':
      warnings.push(`Unknown block "${block.originalType}" preserved as editable fallback box in DOCX.`);
      return buildBoxParagraphs(`Unsupported Content (${block.originalType})`, block.fallbackText, 'B45309', 'FFFBEB');
  }
}

export async function exportDocx(
  ctx: ExportContext,
  options: DocxExportOptions = {}
): Promise<ExportResult> {
  const { book, media } = ctx;
  const warnings: string[] = [];
  const textCollector: string[] = [];
  const children: (Paragraph | Table)[] = [];
  const embeddedCounter = { count: 0 };

  const includeCover = options.includeCoverPage ?? book.settings.includeCoverPage;
  const includeToc = options.includeToc ?? book.settings.includeToc;
  const includeHeadersFooters = options.includeHeadersFooters ?? book.settings.includeHeadersFooters;
  const includePageNumbers = options.includePageNumbers ?? book.settings.includePageNumbers;
  const pageDims = pageSizeTwips(book.settings.pageSize || 'A4');

  if (includeCover) {
    children.push(
      new Paragraph({ text: '', spacing: { before: 1600 } }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        heading: HeadingLevel.TITLE,
        children: [new DocxTextRun({ text: book.settings.title, bold: true, size: 52, font: 'Calibri' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 480 },
        children: [new DocxTextRun({ text: book.settings.subtitle, italics: true, size: 26, color: '4B5563', font: 'Calibri' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new DocxTextRun({
            text: `${book.settings.author} · ${new Date(book.generatedAt).toLocaleDateString()}`,
            size: 20,
            color: '6B7280',
            font: 'Calibri',
          }),
        ],
      }),
      new Paragraph({ children: [new PageBreak()] })
    );
  }

  if (includeToc && book.chapters.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        text: 'Table of Contents',
        spacing: { after: 200 },
      })
    );
    for (const ch of book.chapters) {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [new DocxTextRun({ text: ch.title, bold: true, font: 'Calibri' })],
        })
      );
      for (const sec of ch.sections) {
        children.push(
          new Paragraph({
            indent: { left: 360 },
            spacing: { after: 40 },
            children: [new DocxTextRun({ text: sec.title, color: '4B5563', size: 20, font: 'Calibri' })],
          })
        );
      }
    }
    children.push(new Paragraph({ children: [new PageBreak()] }));
  }

  for (let cIdx = 0; cIdx < book.chapters.length; cIdx++) {
    const ch = book.chapters[cIdx];
    if (cIdx > 0 && ch.pageBreakBefore) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
    textCollector.push(ch.title);
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        text: ch.title,
        spacing: { before: 120, after: 120 },
      })
    );
    if (ch.subtitle) {
      children.push(
        new Paragraph({
          spacing: { after: 160 },
          children: [new DocxTextRun({ text: ch.subtitle, italics: true, color: '6B7280', font: 'Calibri' })],
        })
      );
    }

    for (const sec of ch.sections) {
      textCollector.push(sec.title);
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          text: sec.title,
          spacing: { before: 180, after: 90 },
        })
      );
      for (const block of sec.blocks) {
        children.push(...(await blockToDocxElements(block, media, warnings, textCollector, embeddedCounter)));
      }
    }
  }

  if (book.settings.includeExtractionWarnings && book.warnings.length > 0) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({ heading: HeadingLevel.HEADING_1, text: 'Extraction Report Warnings' })
    );
    for (const w of book.warnings) {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new DocxTextRun({ text: `[${w.severity.toUpperCase()}] ${w.code}: `, bold: true, font: 'Calibri' }),
            new DocxTextRun({ text: w.message, font: 'Calibri' }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    creator: book.settings.author,
    title: book.settings.title,
    description: book.settings.subject,
    sections: [
      {
        properties: {
          page: {
            size: pageDims,
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        headers: includeHeadersFooters
          ? {
              default: new Header({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [new DocxTextRun({ text: book.settings.headerText, size: 16, color: '6B7280', font: 'Calibri' })],
                  }),
                ],
              }),
            }
          : undefined,
        footers:
          includeHeadersFooters || includePageNumbers
            ? {
                default: new Footer({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [
                        ...(includeHeadersFooters
                          ? [new DocxTextRun({ text: `${book.settings.footerText}   `, size: 16, color: '6B7280', font: 'Calibri' })]
                          : []),
                        ...(includePageNumbers
                          ? [
                              new DocxTextRun({ text: 'Page ', size: 16, color: '6B7280', font: 'Calibri' }),
                              new DocxTextRun({ children: [PageNumber.CURRENT], size: 16, color: '6B7280', font: 'Calibri' }),
                              new DocxTextRun({ text: ' of ', size: 16, color: '6B7280', font: 'Calibri' }),
                              new DocxTextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '6B7280', font: 'Calibri' }),
                            ]
                          : []),
                      ],
                    }),
                  ],
                }),
              }
            : undefined,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const baseName = sanitizeFilename(book.settings.title || 'extracter-book').replace(/\s+/g, '-');
  return {
    format: 'docx',
    filename: `${baseName}.docx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    blob,
    sizeBytes: blob.size,
    textPreview: textCollector.join('\n'),
    assetCount: embeddedCounter.count,
    warnings,
  };
}
