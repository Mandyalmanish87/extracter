import type { ExtractionIssue } from '../ucr/types';
import { buildExtractionReport, makeId } from '../ucr/helpers';
import { validateChatGptShareUrl } from '../security/sanitize';
import { chatGptExportAdapter } from './chatgptExportAdapter';
import { htmlAdapter } from './htmlAdapter';
import type { ImportAdapter, ImportOptions, ImportResult } from './types';

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

export type SharedHtmlKind = 'structured_json' | 'rendered_messages' | 'page_shell_only' | 'empty';

/**
 * Inspects an HTML string to distinguish real captured conversation HTML
 * from an empty dynamic ChatGPT page shell (e.g., Ctrl+S / View Source).
 */
export function detectHtmlContentKind(html: string): SharedHtmlKind {
  if (!html || !html.trim()) return 'empty';
  if (extractEmbeddedSharedConversationJson(html)) return 'structured_json';
  if (/data-message-author-role=["'](user|assistant|system|tool)["']/i.test(html)) {
    return 'rendered_messages';
  }
  if (/chatgpt|__next|__remixContext|_next\/static|oaiusercontent/i.test(html)) {
    return 'page_shell_only';
  }
  return 'empty';
}

/**
 * Safely inspects publicly retrieved or user-pasted shared ChatGPT HTML for an
 * embedded hydration JSON payload (e.g. __NEXT_DATA__ -> serverResponse.data)
 * containing a `mapping` tree or `linear_conversation` array.
 */
export function extractEmbeddedSharedConversationJson(html: string): Record<string, unknown> | null {
  if (!html || typeof html !== 'string') return null;

  const nextDataMatch = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (nextDataMatch) {
    try {
      const parsed = JSON.parse(nextDataMatch[1]);
      const data =
        asRecord(asRecord(asRecord(asRecord(parsed)?.props)?.pageProps)?.serverResponse)?.data ??
        asRecord(asRecord(asRecord(parsed)?.props)?.pageProps)?.data;
      const dRec = asRecord(data);
      if (dRec && (dRec.mapping || Array.isArray(dRec.linear_conversation))) {
        if (!dRec.mapping && Array.isArray(dRec.linear_conversation)) {
          const mapping: Record<string, unknown> = {};
          for (const node of dRec.linear_conversation) {
            const nRec = asRecord(node);
            if (nRec && typeof nRec.id === 'string') {
              mapping[nRec.id] = nRec;
            }
          }
          return { ...dRec, mapping };
        }
        return dRec;
      }
    } catch {
      // fall through to DOM parser
    }
  }

  return null;
}

/**
 * Parses HTML from a publicly accessible or captured shared ChatGPT page
 * into the canonical UCR. Never returns an empty "successful" import.
 */
export async function importSharedPageHtml(
  html: string,
  sourceUrl: string,
  options?: ImportOptions
): Promise<ImportResult> {
  const kind = detectHtmlContentKind(html);
  const incompleteDetected = /aria-busy=["']true["']|result-streaming/i.test(html);

  if (kind === 'page_shell_only') {
    return buildFailedUrlResult(
      sourceUrl,
      'This HTML file contains only the ChatGPT page shell (no rendered conversation messages or embedded hydration data).',
      'Browser-saved HTML (Ctrl+S / View Source) often misses dynamically rendered messages. Load the EXTRACTER Chrome Extension from browser-extension/, open the shared link in Chrome, and click "Capture This Conversation".'
    );
  }

  const embedded = extractEmbeddedSharedConversationJson(html);
  if (embedded) {
    options?.onProgress?.({
      phase: 'parsing',
      percent: 60,
      message: 'Extracted structured shared conversation JSON payload…',
    });
    const result = await chatGptExportAdapter.importText!(
      JSON.stringify([embedded]),
      sourceUrl,
      options
    );
    result.project.sourceUrl = sourceUrl;
    result.project.report.sourceAdapter = 'chatgpt-shared-url';
    result.project.report.sourceLabel = sourceUrl;
    const hasMissing = result.project.report.missingMedia > 0;
    const hasUnsupported = result.project.report.unsupportedBlocks > 0;
    if (hasMissing || hasUnsupported || incompleteDetected) {
      result.project.report.status = 'partial';
      result.partial = true;
    } else {
      result.project.report.status = 'complete';
      result.partial = false;
    }
    return result;
  }

  options?.onProgress?.({
    phase: 'parsing',
    percent: 60,
    message: 'Parsing sanitized HTML structure from captured shared page…',
  });
  const parsed = await htmlAdapter.importText!(html, sourceUrl, options);
  parsed.project.sourceUrl = sourceUrl;
  parsed.project.report.sourceAdapter = 'chatgpt-shared-url';
  parsed.project.report.sourceLabel = sourceUrl;

  if (parsed.project.report.totalMessages > 0) {
    parsed.project.report.status = 'partial';
    parsed.project.report.issues.unshift({
      id: makeId('issue'),
      severity: 'warning',
      code: incompleteDetected ? 'SHARED_URL_INCOMPLETE' : 'SHARED_URL_DOM_PARTIAL',
      message: incompleteDetected
        ? 'Captured HTML contains loading/streaming indicators; some messages may be incomplete.'
        : 'Extracted from rendered HTML DOM without embedded hydration JSON. Verify message ordering, branches, math source, and media pointers.',
    });
    parsed.partial = true;
    parsed.warnings.unshift('Extracted from HTML DOM (partial fidelity — verify equations & media).');
  } else {
    parsed.project.report.status = 'failed';
    parsed.partial = true;
    parsed.warnings.unshift('No readable conversation messages were detected in the HTML payload.');
  }
  return parsed;
}

export const sharedUrlAdapter: ImportAdapter = {
  id: 'chatgpt-shared-url',
  name: 'ChatGPT Shared URL (Primary)',
  description:
    'Extracts a single publicly shared ChatGPT conversation directly into canonical UCR with honest partial/CORS fallback.',
  supportedExtensions: [],

  canHandleFile(): boolean {
    return false;
  },

  async importUrl(rawUrl: string, options?: ImportOptions): Promise<ImportResult> {
    const validation = validateChatGptShareUrl(rawUrl);
    if (!validation.valid || !validation.normalizedUrl) {
      throw new Error(validation.reason || 'Invalid ChatGPT shared URL.');
    }

    options?.onProgress?.({
      phase: 'reading',
      percent: 15,
      message: `Attempting public retrieval of ${validation.normalizedUrl}…`,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    if (options?.signal) {
      options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const fallbackSuggestion =
      'Direct retrieval is blocked by browser security. Use the EXTRACTER Chrome Extension to capture the open shared conversation.';

    try {
      const response = await fetch(validation.normalizedUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        signal: controller.signal,
        headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
      });

      if (!response.ok) {
        const statusMsg =
          response.status === 404
            ? 'This shared conversation was deleted or does not exist (HTTP 404).'
            : response.status === 401 || response.status === 403
              ? `This shared conversation is inaccessible or requires authentication (HTTP ${response.status}).`
              : `Remote server returned HTTP ${response.status}.`;
        return buildFailedUrlResult(validation.normalizedUrl, statusMsg, fallbackSuggestion);
      }

      const contentType = response.headers.get('content-type') || '';
      const body = await response.text();

      if (contentType.includes('application/json')) {
        const jsonRes = await chatGptExportAdapter.importText!(body, validation.normalizedUrl, options);
        jsonRes.project.sourceUrl = validation.normalizedUrl;
        jsonRes.project.report.sourceAdapter = 'chatgpt-shared-url';
        return jsonRes;
      }

      if (contentType.includes('text/html') && body.trim().length > 0) {
        const result = await importSharedPageHtml(body, validation.normalizedUrl, options);
        if (result.partial) result.fallbackSuggestion = fallbackSuggestion;
        return result;
      }

      return buildFailedUrlResult(
        validation.normalizedUrl,
        `Unexpected response content type "${contentType || 'unknown'}".`,
        fallbackSuggestion
      );
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const msg = isAbort
        ? 'Request timed out or was cancelled before the shared page responded.'
        : 'Direct retrieval is blocked by browser security. Use the EXTRACTER Chrome Extension to capture the open shared conversation.';
      return buildFailedUrlResult(validation.normalizedUrl, msg, fallbackSuggestion);
    } finally {
      clearTimeout(timeout);
    }
  },
};

function buildFailedUrlResult(url: string, reason: string, fallbackSuggestion: string): ImportResult {
  const issues: ExtractionIssue[] = [
    {
      id: makeId('issue'),
      severity: 'error',
      code: 'SHARED_URL_ACCESS_BLOCKED',
      message: reason,
    },
  ];

  const report = buildExtractionReport({
    sourceAdapter: 'chatgpt-shared-url',
    sourceLabel: url,
    conversations: [],
    media: {},
    issues,
    forceStatus: 'failed',
  });

  const now = Date.now();
  return {
    project: {
      id: makeId('proj'),
      name: 'Blocked Shared Link',
      createdAt: now,
      updatedAt: now,
      conversations: [],
      media: {},
      report,
      sourceUrl: url,
    },
    partial: true,
    warnings: [reason],
    fallbackSuggestion,
  };
}
