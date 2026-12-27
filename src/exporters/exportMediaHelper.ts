import type { ImageBlock, MediaAsset } from '../ucr/types';
import { dataUrlToBytes } from '../media/mediaManager';
import { sanitizeSvg } from '../security/sanitize';
import { latexToReadableMath } from './latexToReadable';

export interface ResolvedRasterImage {
  dataUrl: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  convertedFrom?: string;
}

function isJsdomOrNonBrowser(): boolean {
  return (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  );
}

/**
 * Pure-JS binary dimension reader for PNG (IHDR) and JPEG (SOF0/SOF1/SOF2).
 * Ensures aspect ratios are preserved accurately even in Node/jsdom or when
 * metadata width/height fields are absent.
 */
export function readPngOrJpegDimensions(
  bytes: Uint8Array,
  mimeType: string
): { width?: number; height?: number } {
  try {
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width at 16..19, height at 20..23
    if (
      (mimeType === 'image/png' ||
        (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) &&
      bytes.length >= 24
    ) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      if (width > 0 && height > 0) return { width, height };
    }

    // JPEG signature: FF D8
    if (
      (mimeType === 'image/jpeg' || mimeType === 'image/jpg' || (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8)) &&
      bytes.length >= 4
    ) {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marker = bytes[i + 1];
        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          const height = (bytes[i + 5] << 8) | bytes[i + 6];
          const width = (bytes[i + 7] << 8) | bytes[i + 8];
          if (width > 0 && height > 0) return { width, height };
          break;
        }
        if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
        const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    // fall through
  }
  return {};
}

/**
 * Scales natural dimensions proportionally to fit inside (maxW, maxH).
 */
export function fitDimensions(
  naturalW: number | undefined,
  naturalH: number | undefined,
  maxW: number,
  maxH: number,
  defaultAspect = 0.62
): { width: number; height: number } {
  if (!naturalW || !naturalH || naturalW <= 0 || naturalH <= 0) {
    const w = Math.min(maxW, Math.round(maxH / defaultAspect));
    const h = Math.round(w * defaultAspect);
    return { width: Math.max(1, w), height: Math.max(1, h) };
  }
  const scale = Math.min(maxW / naturalW, maxH / naturalH, 1);
  return {
    width: Math.max(1, Math.round(naturalW * scale)),
    height: Math.max(1, Math.round(naturalH * scale)),
  };
}

/**
 * Extracts explicit width/height from an SVG string (width/height attrs or viewBox).
 */
export function parseSvgDimensions(svg: string): { width: number; height: number } {
  const vb = svg.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  const wAttr = svg.match(/<svg[^>]*\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i);
  const hAttr = svg.match(/<svg[^>]*\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i);

  const w = wAttr ? parseFloat(wAttr[1]) : vb ? parseFloat(vb[1]) : 640;
  const h = hAttr ? parseFloat(hAttr[1]) : vb ? parseFloat(vb[2]) : 360;
  return {
    width: Number.isFinite(w) && w > 0 ? Math.min(2000, Math.round(w)) : 640,
    height: Number.isFinite(h) && h > 0 ? Math.min(2000, Math.round(h)) : 360,
  };
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/**
 * Converts any browser-decodable image data URL (WebP, SVG, GIF, BMP, AVIF)
 * to a crisp PNG suitable for both jsPDF and Word DOCX.
 */
export async function rasterizeDataUrlToPng(
  dataUrl: string,
  hintWidth?: number,
  hintHeight?: number,
  scale = 2
): Promise<ResolvedRasterImage | null> {
  if (isJsdomOrNonBrowser()) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4000);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const natW = img.naturalWidth || hintWidth || 640;
        const natH = img.naturalHeight || hintHeight || 360;
        const targetW = Math.min(2000, Math.max(1, Math.round(natW * scale)));
        const targetH = Math.min(2000, Math.max(1, Math.round(natH * scale)));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        // White background prevents transparent SVGs/WebPs from rendering black in PDF viewers
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const pngUrl = canvas.toDataURL('image/png');
        const parsed = dataUrlToBytes(pngUrl);
        if (!parsed) {
          resolve(null);
          return;
        }
        resolve({
          dataUrl: pngUrl,
          bytes: parsed.bytes,
          mimeType: 'image/png',
          width: natW,
          height: natH,
        });
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };

    img.src = dataUrl;
  });
}

/**
 * Sanitizes an SVG diagram and rasterizes it to a PNG data URL + bytes.
 */
export async function rasterizeSvgStringToPng(
  rawSvg: string,
  scale = 2
): Promise<ResolvedRasterImage | null> {
  if (isJsdomOrNonBrowser()) return null;
  const cleaned = sanitizeSvg(rawSvg);
  const { width, height } = parseSvgDimensions(cleaned);

  // Ensure explicit width/height on root <svg> so browsers decode it deterministically
  let normalizedSvg = cleaned;
  if (!/<svg[^>]*\bwidth\s*=/i.test(normalizedSvg)) {
    normalizedSvg = normalizedSvg.replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);
  }
  const encoded = encodeURIComponent(normalizedSvg);
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encoded}`;
  const res = await rasterizeDataUrlToPng(svgDataUrl, width, height, scale);
  if (res) {
    res.convertedFrom = 'image/svg+xml';
  }
  return res;
}

/**
 * Renders a Mermaid flowchart/diagram into a PNG using the bundled Mermaid engine
 * (browser environments only; safely returns null in jsdom/Node).
 */
export async function rasterizeMermaidToPng(code: string): Promise<ResolvedRasterImage | null> {
  if (isJsdomOrNonBrowser() || !code.trim()) return null;
  try {
    const mermaidMod = await import('mermaid');
    const mermaid = mermaidMod.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: 'neutral',
      securityLevel: 'strict',
    });
    const id = `extracter-mmd-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const { svg } = await mermaid.render(id, code);
    const res = await rasterizeSvgStringToPng(svg, 2);
    if (res) res.convertedFrom = 'text/mermaid';
    return res;
  } catch {
    return null;
  }
}

/**
 * Resolves an `ImageBlock` against `media` into PDF/DOCX-compatible PNG or JPEG bytes
 * with verified natural dimensions. Converts WebP/SVG/GIF/BMP/AVIF when running in a browser.
 */
export async function resolveImageForExport(
  block: ImageBlock,
  media: Record<string, MediaAsset>
): Promise<ResolvedRasterImage | null> {
  const asset = block.assetId ? media[block.assetId] : undefined;
  if (block.status === 'missing' || block.status === 'broken') {
    // Only give up if no usable dataUrl/src exists at all
    if (!asset?.dataUrl && !block.src?.startsWith('data:image/')) {
      return null;
    }
  }

  const dataUrl = asset?.dataUrl || block.src;
  if (!dataUrl) {
    return null;
  }

  // Safe remote http(s) URL -> attempt CORS-respecting browser image decode to PNG.
  // Never bypasses CORS/auth; falls back cleanly to honest placeholder if blocked.
  if (!dataUrl.startsWith('data:image/')) {
    if (/^https?:\/\//i.test(dataUrl) && !isJsdomOrNonBrowser()) {
      const remotePng = await rasterizeDataUrlToPng(
        dataUrl,
        block.width || asset?.width,
        block.height || asset?.height,
        1.5
      );
      if (remotePng) {
        remotePng.convertedFrom = 'remote-url';
        return remotePng;
      }
    }
    return null;
  }

  const parsed = dataUrlToBytes(dataUrl);
  if (!parsed) return null;

  const mime = parsed.mimeType.toLowerCase();

  // Directly supported raster formats: PNG and JPEG
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg') {
    const normalizedMime: 'image/png' | 'image/jpeg' = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const headerDims = readPngOrJpegDimensions(parsed.bytes, normalizedMime);
    const width = block.width || asset?.width || headerDims.width || 640;
    const height = block.height || asset?.height || headerDims.height || 400;
    return {
      dataUrl: bytesToDataUrl(parsed.bytes, normalizedMime),
      bytes: parsed.bytes,
      mimeType: normalizedMime,
      width,
      height,
    };
  }

  // SVG data URL -> sanitize & rasterize to PNG
  if (mime === 'image/svg+xml') {
    const svgText = new TextDecoder().decode(parsed.bytes);
    return rasterizeSvgStringToPng(svgText, 2);
  }

  // WebP, GIF, BMP, AVIF, etc. -> rasterize to PNG in browser
  const converted = await rasterizeDataUrlToPng(dataUrl, block.width || asset?.width, block.height || asset?.height, 2);
  if (converted) {
    converted.convertedFrom = mime;
    return converted;
  }
  return null;
}

/**
 * Renders a mathematical equation into a crisp high-DPI PNG using Canvas 2D
 * with Unicode serif/math typography (browser only; returns null in Node/jsdom).
 * Guarantees genuine Greek letters, integrals, summations, roots, arrows, and
 * subscripts/superscripts in standard PDF viewers without needing embedded fonts.
 */
export async function renderEquationToPng(
  latex: string,
  maxWidthPx = 680
): Promise<ResolvedRasterImage | null> {
  if (isJsdomOrNonBrowser()) return null;

  const readable = latexToReadableMath(latex, { winAnsiSafe: false });
  if (!readable.trim()) return null;

  try {
    const scale = 2;
    const fontSize = 16;
    const lineHeight = 25;
    const padX = 16;
    const padY = 12;
    const fontSpec = `${fontSize}px "Cambria Math", "STIX Two Math", "DejaVu Serif", "Georgia", "Times New Roman", serif`;

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    if (!mctx) return null;
    mctx.font = fontSpec;

    const rawLines = readable.split('\n');
    const wrappedLines: string[] = [];
    const innerMaxW = Math.max(120, maxWidthPx - padX * 2);

    for (const rawLine of rawLines) {
      if (mctx.measureText(rawLine).width <= innerMaxW) {
        wrappedLines.push(rawLine);
        continue;
      }
      const words = rawLine.split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (mctx.measureText(candidate).width <= innerMaxW) {
          current = candidate;
        } else {
          if (current) wrappedLines.push(current);
          current = word;
        }
      }
      if (current) wrappedLines.push(current);
    }

    const widest = Math.max(...wrappedLines.map((l) => mctx.measureText(l).width), 80);
    const cssW = Math.min(maxWidthPx, Math.ceil(widest + padX * 2));
    const cssH = Math.ceil(wrappedLines.length * lineHeight + padY * 2);

    const canvas = document.createElement('canvas');
    canvas.width = cssW * scale;
    canvas.height = cssH * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(scale, scale);
    ctx.fillStyle = '#f6f7f9';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.strokeStyle = '#d4d8df';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, cssW - 1, cssH - 1);

    ctx.font = fontSpec;
    ctx.fillStyle = '#181a1f';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    wrappedLines.forEach((line, idx) => {
      const ly = padY + lineHeight * (idx + 0.5);
      ctx.fillText(line, cssW / 2, ly);
    });

    const pngUrl = canvas.toDataURL('image/png');
    const parsed = dataUrlToBytes(pngUrl);
    if (!parsed) return null;

    return {
      dataUrl: pngUrl,
      bytes: parsed.bytes,
      mimeType: 'image/png',
      width: cssW,
      height: cssH,
    };
  } catch {
    return null;
  }
}
