import type { MediaAsset, MediaKind, MediaStatus } from '../ucr/types';
import { makeId } from '../ucr/helpers';
import { sanitizeFilename, sanitizeSvg } from '../security/sanitize';

/**
 * Deterministic fallback hash (FNV-1a 64-bit hex) for environments where
 * crypto.subtle is unavailable (e.g., insecure origins).
 */
function fallbackHashHex(bytes: Uint8Array): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      return fallbackHashHex(bytes);
    }
  }
  return fallbackHashHex(bytes);
}

export function inferMimeType(filename: string, fallback = 'application/octet-stream'): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    avif: 'image/avif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
    json: 'application/json',
    txt: 'text/plain',
    csv: 'text/csv',
    md: 'text/markdown',
  };
  return map[ext] ?? fallback;
}

export function inferMediaKind(mimeType: string): MediaKind {
  if (mimeType === 'image/svg+xml') return 'svg';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('video/')) return 'video';
  return 'attachment';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function dataUrlToBytes(dataUrl: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:([^;,]+)?((?:;[^;,]+)*?),(.*)$/s);
  if (!match) return null;
  const mimeType = (match[1] || 'application/octet-stream').trim();
  const params = match[2] || '';
  const payload = match[3] || '';
  const isBase64 = /;base64(?:$|;)/i.test(params);
  try {
    if (isBase64) {
      const cleaned = payload.replace(/\s+/g, '');
      const binary = atob(cleaned);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { mimeType, bytes };
    }
    const decoded = decodeURIComponent(payload);
    return { mimeType, bytes: new TextEncoder().encode(decoded) };
  } catch {
    return null;
  }
}

async function readImageDimensions(dataUrl: string): Promise<{ width?: number; height?: number }> {
  if (typeof Image === 'undefined' || (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))) {
    return {};
  }
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve({}), 2000);
    img.onload = () => {
      clearTimeout(timer);
      resolve({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({});
    };
    img.src = dataUrl;
  });
}

async function makeThumbnail(dataUrl: string, maxDim = 240): Promise<string | undefined> {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
  ) {
    return undefined;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(undefined), 2000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h || (w <= maxDim && h <= maxDim)) {
          resolve(dataUrl);
          return;
        }
        const scale = Math.min(maxDim / w, maxDim / h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/webp', 0.8));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(undefined);
    };
    img.src = dataUrl;
  });
}

export class MediaManager {
  private assets = new Map<string, MediaAsset>();
  private hashIndex = new Map<string, string>(); // hash -> assetId
  private objectUrls = new Set<string>();
  public deduplicatedCount = 0;

  async addBytes(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType?: string;
    messageId?: string;
    originalUrl?: string;
    generateThumbnail?: boolean;
  }): Promise<MediaAsset> {
    const safeName = sanitizeFilename(params.filename);
    const mimeType = params.mimeType || inferMimeType(safeName);
    const kind = inferMediaKind(mimeType);

    let processedBytes = params.bytes;
    if (kind === 'svg') {
      const rawSvg = new TextDecoder().decode(params.bytes);
      const cleanedSvg = sanitizeSvg(rawSvg);
      processedBytes = new TextEncoder().encode(cleanedSvg);
    }

    const hash = await hashBytes(processedBytes);
    const existingId = this.hashIndex.get(hash);
    if (existingId) {
      const existing = this.assets.get(existingId)!;
      if (params.messageId && !existing.messageIds.includes(params.messageId)) {
        existing.messageIds.push(params.messageId);
      }
      this.deduplicatedCount += 1;
      return existing;
    }

    const id = makeId('media');
    const dataUrl =
      kind === 'image' || kind === 'svg'
        ? `data:${mimeType};base64,${bytesToBase64(processedBytes)}`
        : undefined;

    let width: number | undefined;
    let height: number | undefined;
    let thumbnailUrl: string | undefined;

    if (dataUrl && kind === 'image' && processedBytes.length < 15 * 1024 * 1024) {
      const dims = await readImageDimensions(dataUrl);
      width = dims.width;
      height = dims.height;
      if (params.generateThumbnail !== false) {
        thumbnailUrl = await makeThumbnail(dataUrl);
      }
    } else if (dataUrl && kind === 'svg') {
      thumbnailUrl = dataUrl;
    }

    const asset: MediaAsset = {
      id,
      hash,
      kind,
      filename: safeName,
      mimeType,
      sizeBytes: processedBytes.length,
      width,
      height,
      status: 'available',
      dataUrl,
      thumbnailUrl,
      originalUrl: params.originalUrl,
      messageIds: params.messageId ? [params.messageId] : [],
    };

    this.assets.set(id, asset);
    this.hashIndex.set(hash, id);
    return asset;
  }

  async addDataUrl(params: {
    dataUrl: string;
    filename: string;
    messageId?: string;
    originalUrl?: string;
  }): Promise<MediaAsset> {
    const parsed = dataUrlToBytes(params.dataUrl);
    if (!parsed) {
      return this.registerPlaceholder({
        filename: params.filename,
        status: 'broken',
        messageId: params.messageId,
        originalUrl: params.originalUrl,
        note: 'Malformed data URL payload.',
      });
    }
    return this.addBytes({
      bytes: parsed.bytes,
      filename: params.filename,
      mimeType: parsed.mimeType,
      messageId: params.messageId,
      originalUrl: params.originalUrl,
    });
  }

  registerPlaceholder(params: {
    filename: string;
    mimeType?: string;
    status: MediaStatus;
    messageId?: string;
    originalUrl?: string;
    note?: string;
  }): MediaAsset {
    const safeName = sanitizeFilename(params.filename);
    const mimeType = params.mimeType || inferMimeType(safeName);
    const id = makeId('media');
    const asset: MediaAsset = {
      id,
      hash: `placeholder:${id}`,
      kind: inferMediaKind(mimeType),
      filename: safeName,
      mimeType,
      sizeBytes: 0,
      status: params.status,
      originalUrl: params.originalUrl,
      messageIds: params.messageId ? [params.messageId] : [],
      note: params.note,
    };
    this.assets.set(id, asset);
    return asset;
  }

  getAll(): Record<string, MediaAsset> {
    const out: Record<string, MediaAsset> = {};
    for (const [k, v] of this.assets.entries()) out[k] = v;
    return out;
  }

  get(id: string): MediaAsset | undefined {
    return this.assets.get(id);
  }

  revokeAll(): void {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const url of this.objectUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
    }
    this.objectUrls.clear();
  }
}
