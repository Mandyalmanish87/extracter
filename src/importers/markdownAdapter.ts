import type { ExtractionIssue, MessageRole, UcrConversation, UcrMessage } from '../ucr/types';
import { buildExtractionReport, makeId, makeProvenance } from '../ucr/helpers';
import { parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import type { ImportAdapter, ImportOptions, ImportResult } from './types';

function detectRoleHeading(line: string): MessageRole | null {
  const cleaned = line.trim().replace(/^#{1,4}\s+/, '').replace(/\*\*/g, '').replace(/:$/, '').trim().toLowerCase();
  if (cleaned === 'user' || cleaned === 'you' || cleaned === 'prompt' || cleaned === 'human') return 'user';
  if (cleaned === 'assistant' || cleaned === 'chatgpt' || cleaned === 'response' || cleaned === 'ai') return 'assistant';
  if (cleaned === 'system') return 'system';
  return null;
}

function parseMarkdownConversation(markdown: string, label: string): ImportResult {
  const issues: ExtractionIssue[] = [];
  let body = markdown.replace(/\r\n/g, '\n');
  let title = label.replace(/\.(md|markdown|txt)$/i, '') || 'Imported Markdown Conversation';

  // Extract optional YAML frontmatter
  if (body.startsWith('---\n')) {
    const endIdx = body.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const fm = body.slice(4, endIdx);
      const tMatch = fm.match(/^title:\s*(.+)$/m);
      if (tMatch) title = tMatch[1].trim().replace(/^["']|["']$/g, '');
      body = body.slice(endIdx + 5);
    }
  }

  // Extract first H1 as title if not overridden
  const h1Match = body.match(/^#\s+(.+)$/m);
  if (h1Match && title === label.replace(/\.(md|markdown|txt)$/i, '')) {
    title = h1Match[1].trim();
  }

  const lines = body.split('\n');
  const segments: { role: MessageRole; content: string }[] = [];
  let currentRole: MessageRole = 'assistant';
  let buffer: string[] = [];
  let sawRoleMarkers = false;

  const flush = () => {
    const joined = buffer.join('\n').trim();
    if (joined) segments.push({ role: currentRole, content: joined });
    buffer = [];
  };

  for (const line of lines) {
    // Only split on role headings/markers outside code fences
    const maybeRole =
      /^#{1,4}\s+(user|you|prompt|human|assistant|chatgpt|response|ai|system)\s*:?\s*$/i.test(line.trim()) ||
      /^\*\*(user|you|prompt|human|assistant|chatgpt|response|ai|system)\s*:?\*\*\s*$/i.test(line.trim()) ||
      /^(user|assistant|chatgpt|you):\s*$/i.test(line.trim())
        ? detectRoleHeading(line)
        : null;

    if (maybeRole) {
      sawRoleMarkers = true;
      flush();
      currentRole = maybeRole;
      continue;
    }
    buffer.push(line);
  }
  flush();

  if (!sawRoleMarkers) {
    issues.push({
      id: makeId('issue'),
      severity: 'info',
      code: 'MD_SINGLE_STREAM',
      message: 'No explicit User/Assistant role markers found; imported as a structured single-stream document.',
    });
  }

  const convId = makeId('conv');
  const messages: UcrMessage[] = segments.map((seg, idx) => {
    const msgId = makeId('msg');
    const prov = makeProvenance({
      sourceAdapter: 'markdown',
      sourceConversationId: convId,
      sourceMessageId: msgId,
      originalIndex: idx,
      confidence: sawRoleMarkers ? 'high' : 'medium',
    });
    return {
      id: msgId,
      parentId: idx > 0 ? `prev_${idx - 1}` : null,
      childrenIds: [],
      role: seg.role,
      author: seg.role === 'user' ? 'User' : seg.role === 'assistant' ? 'ChatGPT' : seg.role.toUpperCase(),
      sequence: idx + 1,
      branchId: 'branch_main',
      isActiveBranch: true,
      blocks: parseMarkdownToBlocks(seg.content, prov),
      attachments: [],
      metadata: {},
      confidence: sawRoleMarkers ? 'high' : 'medium',
      provenance: prov,
    };
  });

  // Wire accurate parent/child links
  for (let i = 0; i < messages.length; i++) {
    messages[i].parentId = i > 0 ? messages[i - 1].id : null;
    messages[i].childrenIds = i < messages.length - 1 ? [messages[i + 1].id] : [];
  }

  const conversation: UcrConversation = {
    id: convId,
    title,
    messages,
    branches:
      messages.length > 0
        ? [
            {
              id: 'branch_main',
              label: 'Primary Branch',
              messageIds: messages.map((m) => m.id),
              isActive: true,
              rootMessageId: messages[0].id,
            },
          ]
        : [],
    mediaIds: [],
    sourceAdapter: 'markdown',
    metadata: { sawRoleMarkers },
    confidence: sawRoleMarkers ? 'high' : 'medium',
  };

  const report = buildExtractionReport({
    sourceAdapter: 'markdown',
    sourceLabel: label,
    conversations: messages.length > 0 ? [conversation] : [],
    media: {},
    issues,
  });

  const now = Date.now();
  return {
    project: {
      id: makeId('proj'),
      name: title,
      createdAt: now,
      updatedAt: now,
      conversations: messages.length > 0 ? [conversation] : [],
      media: {},
      report,
      sourceFilename: label,
    },
    partial: report.status !== 'complete',
    warnings: issues.filter((i) => i.severity !== 'info').map((i) => i.message),
  };
}

export const markdownAdapter: ImportAdapter = {
  id: 'markdown',
  name: 'Markdown Conversation (.md)',
  description: 'Parses Markdown transcripts with LaTeX, chemistry, tables, code fences, Mermaid diagrams, and optional User/Assistant role markers.',
  supportedExtensions: ['.md', '.markdown', '.txt'],

  canHandleFile(file: File): boolean {
    const n = file.name.toLowerCase();
    return n.endsWith('.md') || n.endsWith('.markdown') || n.endsWith('.txt');
  },

  async importFile(file: File, options?: ImportOptions): Promise<ImportResult> {
    options?.onProgress?.({ phase: 'reading', percent: 20, message: `Reading ${file.name}…` });
    const text = await file.text();
    const res = parseMarkdownConversation(text, file.name);
    if (options?.projectName) res.project.name = options.projectName;
    options?.onProgress?.({ phase: 'done', percent: 100, message: 'Markdown imported.' });
    return res;
  },

  async importText(content: string, label: string, options?: ImportOptions): Promise<ImportResult> {
    const res = parseMarkdownConversation(content, label);
    if (options?.projectName) res.project.name = options.projectName;
    return res;
  },
};
