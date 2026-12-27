import DOMPurify from 'dompurify';

export interface ExtractionLimits {
  maxZipBytes: number;
  maxZipFiles: number;
  maxSingleFileBytes: number;
  maxMessageCount: number;
}

export const DEFAULT_EXTRACTION_LIMITS: ExtractionLimits = {
  maxZipBytes: 250 * 1024 * 1024, // 250 MB
  maxZipFiles: 5000,
  maxSingleFileBytes: 50 * 1024 * 1024, // 50 MB
  maxMessageCount: 25000,
};

const SUPPORTED_SHARE_HOSTS = new Set([
  'chatgpt.com',
  'www.chatgpt.com',
  'chat.openai.com',
  'www.chat.openai.com',
]);

/**
 * Validates whether a path inside a ZIP archive is safe (no path traversal / Zip Slip).
 */
export function isSafeArchivePath(entryPath: string): boolean {
  if (!entryPath || entryPath.includes('\0')) return false;
  // Normalize backslashes for Windows-created archives
  const normalized = entryPath.replace(/\\/g, '/');
  // Reject absolute paths or drive letters
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  // Reject parent directory traversal segments
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..')) return false;
  return true;
}

/**
 * Sanitizes a filename for safe display or export archiving.
 */
export function sanitizeFilename(name: string, fallback = 'asset'): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? fallback;
  const cleaned = base.replace(/[^\w.\-()+ ]+/g, '_').replace(/\.{2,}/g, '.').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

/**
 * Checks whether a URL uses a safe scheme (http, https, mailto, or data:image/*).
 */
export function isSafeUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export interface SharedUrlValidation {
  valid: boolean;
  normalizedUrl?: string;
  shareId?: string;
  reason?: string;
}

/**
 * Validates a ChatGPT shared conversation URL strictly.
 */
export function validateChatGptShareUrl(rawUrl: string): SharedUrlValidation {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Please enter a ChatGPT shared conversation URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format. Include https:// prefix.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only https:// URLs are supported.' };
  }
  if (!SUPPORTED_SHARE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      valid: false,
      reason: `Unsupported domain "${parsed.hostname}". Supported domains: chatgpt.com, chat.openai.com.`,
    };
  }
  const match = parsed.pathname.match(/^\/share\/([a-zA-Z0-9\-_]{8,})\/?$/);
  if (!match) {
    return {
      valid: false,
      reason: 'URL must point to a shared conversation path like https://chatgpt.com/share/<id>.',
    };
  }
  return {
    valid: true,
    normalizedUrl: `https://chatgpt.com/share/${match[1]}`,
    shareId: match[1],
  };
}

/**
 * Sanitizes untrusted HTML using DOMPurify.
 */
export function sanitizeHtml(dirty: string): string {
  return DOMPurify.sanitize(dirty, {
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'style'],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ['data-message-author-role', 'data-role'],
  });
}

/**
 * Sanitizes untrusted SVG markup to prevent XSS / script execution.
 */
export function sanitizeSvg(dirtySvg: string): string {
  if (!dirtySvg || typeof dirtySvg !== 'string') return '';
  return DOMPurify.sanitize(dirtySvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'animate', 'set'],
    FORBID_ATTR: [
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onmouseout',
      'onfocus',
      'onblur',
      'xmlns:xlink',
    ],
  });
}

/**
 * Escapes HTML special characters for safe embedding in generated HTML documents.
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
