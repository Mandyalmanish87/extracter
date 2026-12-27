import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileWarning,
  Info,
  XCircle,
} from 'lucide-react';
import type { CaptureDiagnostics, ExtracterProject } from '../ucr/types';

interface ExtractionReportScreenProps {
  project: ExtracterProject;
  onContinueToEditor: () => void;
}

function buildSafeDiagnosticsExport(project: ExtracterProject): CaptureDiagnostics {
  const { report } = project;
  const existing = report.diagnostics;
  const conv = project.conversations[0];
  const fallbackMessages = conv?.messages ?? [];

  return {
    captureId: existing?.captureId ?? `report_${report.timestamp}`,
    conversationId: existing?.conversationId ?? conv?.id,
    sourceUrl: existing?.sourceUrl ?? project.sourceUrl,
    captureTimestamp: existing?.captureTimestamp ?? report.timestamp,
    detectionStrategy: existing?.detectionStrategy ?? report.sourceAdapter,
    contentHash: existing?.contentHash,
    status: report.status,
    completenessReasons: existing?.completenessReasons ?? report.issues.map((i) => `${i.code}: ${i.message}`),
    hasAuthoritativeSourceCount: existing?.hasAuthoritativeSourceCount ?? false,
    loadingCompleted: existing?.loadingCompleted,
    traversalCompleted: existing?.traversalCompleted,
    activeStreamingIndicators: existing?.activeStreamingIndicators ?? [],
    reachedBeginning: existing?.reachedBeginning,
    reachedEnd: existing?.reachedEnd,
    timedOut: existing?.timedOut,
    scrollStalled: existing?.scrollStalled,
    scrollContainerSelector: existing?.scrollContainerSelector,
    scrollContainerMethod: existing?.scrollContainerMethod,
    initialScrollTop: existing?.initialScrollTop,
    beginningScrollTop: existing?.beginningScrollTop,
    endReachedScrollTop: existing?.endReachedScrollTop,
    restoredFinalScrollTop: existing?.restoredFinalScrollTop,
    scrollHeight: existing?.scrollHeight,
    clientHeight: existing?.clientHeight,
    maxScrollTop: existing?.maxScrollTop,
    scrollAttempts: existing?.scrollAttempts,
    expectedScrollMoves: existing?.expectedScrollMoves,
    successfulScrollMoves: existing?.successfulScrollMoves,
    traversalElapsedMs: existing?.traversalElapsedMs,
    traversalBudgetMs: existing?.traversalBudgetMs,
    remainingBudgetMs: existing?.remainingBudgetMs,
    scrollPasses: existing?.scrollPasses ?? 0,
    abortReason: existing?.abortReason ?? null,
    peakMarkersSeen: existing?.peakMarkersSeen,
    katexNodes: existing?.katexNodes,
    firstMessage:
      existing?.firstMessage ??
      (fallbackMessages[0]
        ? {
            index: 1,
            id: fallbackMessages[0].id,
            role: fallbackMessages[0].role,
            fingerprint: String(fallbackMessages[0].metadata?.fingerprint ?? fallbackMessages[0].id),
          }
        : null),
    lastMessage:
      existing?.lastMessage ??
      (fallbackMessages.length > 0
        ? {
            index: fallbackMessages.length,
            id: fallbackMessages[fallbackMessages.length - 1].id,
            role: fallbackMessages[fallbackMessages.length - 1].role,
            fingerprint: String(
              fallbackMessages[fallbackMessages.length - 1].metadata?.fingerprint ??
                fallbackMessages[fallbackMessages.length - 1].id
            ),
          }
        : null),
    perMessageManifest: existing?.perMessageManifest,
    scrollPassLogs: existing?.scrollPassLogs ?? [],
    ledger: existing?.ledger,
    ledgerAudit: existing?.ledgerAudit,
    dedupDecisionStats: existing?.dedupDecisionStats,
    dedupDecisions: existing?.dedupDecisions,
    suspiciousDecisions: existing?.suspiciousDecisions,
    reconciliation: {
      domMessagesDiscovered: existing?.reconciliation?.domMessagesDiscovered ?? report.totalMessages,
      messagesAccepted: existing?.reconciliation?.messagesAccepted ?? report.totalMessages,
      messagesRejected: existing?.reconciliation?.messagesRejected ?? 0,
      messagesAccumulated: existing?.reconciliation?.messagesAccumulated ?? report.totalMessages,
      messagesDeduplicated: existing?.reconciliation?.messagesDeduplicated ?? 0,
      messagesUpdatedHydrated: existing?.reconciliation?.messagesUpdatedHydrated ?? 0,
      messagesSent: existing?.reconciliation?.messagesSent ?? report.totalMessages,
      messagesNormalized: existing?.reconciliation?.messagesNormalized ?? report.totalMessages,
      messagesDroppedEmpty: existing?.reconciliation?.messagesDroppedEmpty ?? 0,
      messagesPersisted: report.totalMessages,
      messagesDisplayed: report.totalMessages,
      unexplainedLoss: existing?.reconciliation?.unexplainedLoss ?? 0,
    },
    captureDecision: existing?.captureDecision ?? report.status,
    captureBlockedReason: existing?.captureBlockedReason ?? null,
  };
}

export function ExtractionReportScreen({ project, onContinueToEditor }: ExtractionReportScreenProps) {
  const { report } = project;
  const [copiedDiag, setCopiedDiag] = useState(false);

  const diag = buildSafeDiagnosticsExport(project);
  const rec = diag.reconciliation!;

  const handleCopyDiagnostics = async () => {
    const json = JSON.stringify(diag, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleDownloadDiagnostics = () => {
    const json = JSON.stringify(diag, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `extracter-diagnostics-${diag.captureId || 'capture'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const stats = [
    { label: 'Conversations', value: report.totalConversations },
    { label: 'Total Messages', value: report.totalMessages },
    { label: 'User Messages', value: report.userMessages },
    { label: 'Assistant Messages', value: report.assistantMessages },
    { label: 'Equations', value: report.equations },
    { label: 'Code Blocks', value: report.codeBlocks },
    { label: 'Tables', value: report.tables },
    { label: 'Diagrams', value: report.diagrams },
    { label: 'Images', value: report.images },
    { label: 'Links', value: report.links },
    { label: 'Branches', value: report.branches },
    { label: 'Attachments', value: report.attachments },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <header className="flex flex-col justify-between gap-4 border-b border-[#2a2a2a] pb-6 md:flex-row md:items-end">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.14em] text-[#aa88ff]">
            Step 2 · Transparent Audit
          </div>
          <h1 className="mt-1 font-editorial text-3xl text-[#f4f5f0]">Extraction Report</h1>
          <p className="mt-1 text-sm text-[#8f968f]">
            Source: <span className="text-[#dce0da]">{report.sourceLabel}</span> ({report.sourceAdapter})
          </p>
        </div>
        <button
          type="button"
          onClick={onContinueToEditor}
          className="inline-flex items-center gap-2 rounded-md bg-[#aa88ff] px-5 py-2.5 text-sm font-semibold text-[#000000] hover:bg-[#bb9fff]"
        >
          Open Reconstruction Editor
          <ArrowRight className="h-4 w-4" />
        </button>
      </header>

      {/* Status Banner */}
      <div
        className={`flex items-start gap-3 rounded-xl border p-4 ${
          report.status === 'complete'
            ? 'border-[#aa88ff]/35 bg-[#aa88ff]/8 text-[#e6ddff]'
            : report.status === 'partial'
              ? 'border-amber-500/40 bg-amber-500/8 text-amber-100'
              : 'border-red-500/40 bg-red-500/8 text-red-100'
        }`}
      >
        {report.status === 'complete' ? (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#aa88ff]" />
        ) : report.status === 'partial' ? (
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        ) : (
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
        )}
        <div>
          <div className="text-sm font-semibold uppercase tracking-wide">
            Extraction Status: {report.status}
          </div>
          <p className="mt-0.5 text-xs opacity-85">
            {report.status === 'complete'
              ? 'All detected content blocks were normalized cleanly into canonical UCR without missing media or errors.'
              : 'Some items require attention (missing media, unsupported custom content types, or parsing warnings). Nothing was silently dropped.'}
          </p>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-4">
            <div className="font-mono text-2xl font-semibold text-[#f4f5f0]">{s.value}</div>
            <div className="mt-1 text-[11px] text-[#8f968f]">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Attention Counters */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8f968f]">Missing Media</div>
          <div className={`mt-1 font-mono text-xl font-semibold ${report.missingMedia > 0 ? 'text-amber-300' : 'text-[#aa88ff]'}`}>
            {report.missingMedia}
          </div>
        </div>
        <div className="rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8f968f]">Unsupported Blocks</div>
          <div className={`mt-1 font-mono text-xl font-semibold ${report.unsupportedBlocks > 0 ? 'text-amber-300' : 'text-[#aa88ff]'}`}>
            {report.unsupportedBlocks}
          </div>
        </div>
        <div className="rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8f968f]">Parsing Errors</div>
          <div className={`mt-1 font-mono text-xl font-semibold ${report.parsingErrors > 0 ? 'text-red-400' : 'text-[#aa88ff]'}`}>
            {report.parsingErrors}
          </div>
        </div>
        <div className="rounded-lg border border-[#2a2a2a] bg-[#0a0a0a] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8f968f]">Deduplicated Media</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#eceee9]">{report.deduplicatedMedia}</div>
        </div>
      </div>

      {/* Persistent Capture Diagnostics (ALWAYS accessible after every capture) */}
      <section
        data-testid="persistent-diagnostics-section"
        className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6"
      >
        <div className="flex flex-col justify-between gap-3 border-b border-[#1f1f1f] pb-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#eceee9]">
              <Activity className="h-4 w-4 text-[#aa88ff]" />
              Capture Diagnostics
            </h2>
            <p className="mt-0.5 text-[11px] text-[#8f968f]">
              Capture ID: <span className="font-mono text-[#c3c9c2]">{diag.captureId}</span> · Timestamp:{' '}
              <span className="font-mono text-[#c3c9c2]">
                {diag.captureTimestamp ? new Date(diag.captureTimestamp).toISOString() : 'n/a'}
              </span>{' '}
              · Safe metadata only (no conversation text).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyDiagnostics()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2a2a2a] bg-[#141414] px-3 py-1.5 text-[11px] font-mono text-[#dce0da] hover:border-[#aa88ff]/60 hover:text-white"
            >
              {copiedDiag ? <Check className="h-3.5 w-3.5 text-[#aa88ff]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedDiag ? 'Copied' : 'Copy Diagnostics JSON'}
            </button>
            <button
              type="button"
              onClick={handleDownloadDiagnostics}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2a2a2a] bg-[#141414] px-3 py-1.5 text-[11px] font-mono text-[#dce0da] hover:border-[#aa88ff]/60 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Download Diagnostics JSON
            </button>
          </div>
        </div>

        {/* Stage-by-stage reconciliation */}
        <div className="mt-5">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#8f968f]">
            Pipeline Reconciliation
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4 lg:grid-cols-6">
            {[
              ['DOM Discovered', rec.domMessagesDiscovered],
              ['Accepted', rec.messagesAccepted],
              ['Accumulated', rec.messagesAccumulated],
              ['Deduplicated', rec.messagesDeduplicated],
              ['Hydrated Updates', rec.messagesUpdatedHydrated],
              ['Sent', rec.messagesSent],
              ['Normalized', rec.messagesNormalized],
              ['Dropped Empty', rec.messagesDroppedEmpty],
              ['Persisted', rec.messagesPersisted],
              ['Displayed', rec.messagesDisplayed],
              ['Rejected', rec.messagesRejected],
              ['Unexplained Loss', rec.unexplainedLoss],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded border border-[#1f1f1f] bg-[#0f1113] p-2.5">
                <div
                  className={`font-mono text-base font-semibold ${
                    label === 'Unexplained Loss' && Number(val) > 0 ? 'text-red-400' : 'text-[#eceee9]'
                  }`}
                >
                  {val}
                </div>
                <div className="text-[10px] text-[#8f968f]">{label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Scroll traversal summary + boundary verification */}
        <div className="mt-5 grid gap-4 text-[11px] md:grid-cols-2">
          <div className="space-y-1 rounded border border-[#1f1f1f] bg-[#0f1113] p-3 text-[#c3c9c2]">
            <div className="mb-1.5 font-mono uppercase tracking-wider text-[#8f968f]">Scroll Traversal Summary</div>
            <div>Strategy: <span className="font-mono text-[#eceee9]">{diag.detectionStrategy || 'n/a'}</span></div>
            <div>Container: <span className="font-mono text-[#eceee9]">{diag.scrollContainerSelector || 'n/a'}</span></div>
            <div>Passes / Attempts / Moves: <span className="font-mono text-[#eceee9]">{diag.scrollPasses ?? 0} / {diag.scrollAttempts ?? 0} / {diag.successfulScrollMoves ?? 0}</span></div>
            <div>Expected / Actual Moves: <span className="font-mono text-[#eceee9]">{diag.expectedScrollMoves ?? 'n/a'} / {diag.successfulScrollMoves ?? 0}</span></div>
            <div>Elapsed / Budget / Remaining: <span className="font-mono text-[#eceee9]">{diag.traversalElapsedMs ?? 'n/a'}ms / {diag.traversalBudgetMs ?? 'n/a'}ms / {diag.remainingBudgetMs ?? 'n/a'}ms</span></div>
            <div>Scroll Top (init / beg / end): <span className="font-mono text-[#eceee9]">{diag.initialScrollTop ?? 'n/a'} / {diag.beginningScrollTop ?? 'n/a'} / {diag.endReachedScrollTop ?? 'n/a'}</span></div>
            <div>Dimensions (height / client / max): <span className="font-mono text-[#eceee9]">{diag.scrollHeight ?? 'n/a'} / {diag.clientHeight ?? 'n/a'} / {diag.maxScrollTop ?? 'n/a'}</span></div>
            <div>Boundaries (Beginning / End): <span className="font-mono text-[#eceee9]">{diag.reachedBeginning === undefined ? 'n/a' : String(diag.reachedBeginning)} / {diag.reachedEnd === undefined ? 'n/a' : String(diag.reachedEnd)}</span></div>
            {diag.abortReason && (
              <div className="text-amber-300">Abort Reason: <span className="font-mono">{diag.abortReason}</span></div>
            )}
          </div>

          <div className="space-y-1 rounded border border-[#1f1f1f] bg-[#0f1113] p-3 text-[#c3c9c2]">
            <div className="mb-1.5 font-mono uppercase tracking-wider text-[#8f968f]">Status &amp; Boundary Identities</div>
            <div>Decision: <span className="font-mono text-[#eceee9]">{diag.captureDecision || report.status}</span></div>
            <div>Loading Completed: <span className="font-mono text-[#eceee9]">{diag.loadingCompleted === undefined ? 'n/a' : String(diag.loadingCompleted)}</span></div>
            <div>Active Streaming Indicators: <span className="font-mono text-[#eceee9]">{diag.activeStreamingIndicators?.length ?? 0}</span></div>
            <div>Content Hash: <span className="font-mono text-[#aa88ff]">{diag.contentHash || 'n/a'}</span></div>
            <div>First Message: <span className="font-mono text-[#eceee9]">{diag.firstMessage ? `${diag.firstMessage.id} (${diag.firstMessage.role}, ${diag.firstMessage.fingerprint.slice(0, 14)})` : 'none'}</span></div>
            <div>Last Message: <span className="font-mono text-[#eceee9]">{diag.lastMessage ? `${diag.lastMessage.id} (${diag.lastMessage.role}, ${diag.lastMessage.fingerprint.slice(0, 14)})` : 'none'}</span></div>
          </div>
        </div>

        {/* Ledger Audit Summary */}
        {diag.ledgerAudit && (
          <div className="mt-4 rounded border border-[#1f1f1f] bg-[#0f1113] p-3 text-[11px] text-[#c3c9c2]">
            <div className="mb-1.5 font-mono uppercase tracking-wider text-[#8f968f]">Ordered Transcript Ledger Audit</div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono">
              <span>Unique Entries: <strong className="text-[#eceee9]">{diag.ledgerAudit.uniqueLedgerEntries}</strong></span>
              <span>DOM Discovered: <strong className="text-[#eceee9]">{diag.ledgerAudit.domMessagesDiscovered}</strong></span>
              <span>Overlap Dupes: <strong className="text-[#eceee9]">{diag.ledgerAudit.legitimateOverlapDuplicates}</strong></span>
              <span>Hydration Updates: <strong className="text-amber-300">{diag.ledgerAudit.hydrationUpdates}</strong></span>
              <span>Repeated-Content Turns: <strong className="text-[#aa88ff]">{diag.ledgerAudit.repeatedContentOccurrences}</strong></span>
              <span>Unanchored Appends: <strong className={diag.ledgerAudit.unanchoredAppendCount > 0 ? 'text-amber-300' : 'text-[#eceee9]'}>{diag.ledgerAudit.unanchoredAppendCount}</strong></span>
              <span>Same-Role Pairs: <strong className="text-[#eceee9]">{diag.ledgerAudit.consecutiveSameRoleCount}</strong></span>
            </div>
            {diag.ledgerAudit.anomalies.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-amber-200">
                {diag.ledgerAudit.anomalies.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Completeness Reasons */}
        {diag.completenessReasons && diag.completenessReasons.length > 0 && (
          <div className="mt-4 rounded border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] text-amber-200">
            <div className="font-mono uppercase tracking-wider text-amber-300">Completeness Reasons</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {diag.completenessReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Per-pass reconciliation table */}
        {diag.scrollPassLogs && diag.scrollPassLogs.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 text-[11px] font-mono uppercase tracking-wider text-[#8f968f]">
              Per-Pass Reconciliation ({diag.scrollPassLogs.length} passes)
            </div>
            <div className="max-h-72 overflow-auto rounded border border-[#1f1f1f]">
              <table className="w-full text-left font-mono text-[11px] text-[#c3c9c2]">
                <thead className="sticky top-0 bg-[#141414] text-[#8f968f]">
                  <tr>
                    <th className="px-3 py-2">Pass</th>
                    <th className="px-3 py-2">Scroll Top</th>
                    <th className="px-3 py-2">Scroll Height</th>
                    <th className="px-3 py-2">Mounted</th>
                    <th className="px-3 py-2">New</th>
                    <th className="px-3 py-2">Updated</th>
                    <th className="px-3 py-2">Dupes Skipped</th>
                    <th className="px-3 py-2">Accumulated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a1a1a]">
                  {diag.scrollPassLogs.map((p) => (
                    <tr key={p.pass} className="hover:bg-[#121417]">
                      <td className="px-3 py-1.5 text-[#eceee9]">{p.pass}</td>
                      <td className="px-3 py-1.5">{p.scrollTop}</td>
                      <td className="px-3 py-1.5">{p.scrollHeight}</td>
                      <td className="px-3 py-1.5">{p.mountedCount}</td>
                      <td className="px-3 py-1.5 text-[#aa88ff]">{p.newCount}</td>
                      <td className="px-3 py-1.5 text-amber-300">{p.updatedCount}</td>
                      <td className="px-3 py-1.5">{p.duplicatesSkipped}</td>
                      <td className="px-3 py-1.5 font-semibold text-[#f4f5f0]">{p.accumulatedTotal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Archive Structure Inventory */}
      {report.archiveInventory && (
        <section className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6">
          <h2 className="text-sm font-semibold text-[#eceee9]">Archive Structure Inventory</h2>
          <div className="mt-4 grid gap-4 text-xs md:grid-cols-2">
            <div>
              <div className="font-mono uppercase tracking-wider text-[#8f968f]">Schema Variants</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {report.archiveInventory.schemaVariants.map((s) => (
                  <span key={s} className="rounded bg-[#1c1c1c] px-2 py-0.5 font-mono text-[#aa88ff]">{s}</span>
                ))}
              </div>
              <div className="mt-4 font-mono uppercase tracking-wider text-[#8f968f]">Content Types Seen</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {report.archiveInventory.contentTypesSeen.map((ct) => (
                  <span key={ct} className="rounded border border-[#2a2a2a] bg-[#101214] px-2 py-0.5 font-mono text-[#c3c9c2]">{ct}</span>
                ))}
              </div>
            </div>
            <div className="space-y-1.5 text-[#c3c9c2]">
              <div>Total ZIP entries: <span className="font-mono text-[#eceee9]">{report.archiveInventory.totalEntries}</span></div>
              <div>JSON files: <span className="font-mono text-[#eceee9]">{report.archiveInventory.jsonFiles.join(', ') || 'none'}</span></div>
              <div>Media files: <span className="font-mono text-[#eceee9]">{report.archiveInventory.mediaCount}</span></div>
              <div>DALL-E folder detected: <span className="font-mono text-[#eceee9]">{report.archiveInventory.hasDalleFolder ? 'Yes' : 'No'}</span></div>
              <div>Unsafe paths skipped: <span className="font-mono text-[#eceee9]">{report.archiveInventory.skippedUnsafePaths}</span></div>
            </div>
          </div>
        </section>
      )}

      {/* Detailed Issues Inspector */}
      <section className="rounded-xl border border-[#2a2a2a] bg-[#0a0a0a] p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[#eceee9]">
          <FileWarning className="h-4 w-4 text-[#aa88ff]" />
          Warnings &amp; Diagnostics ({report.issues.length})
        </h2>
        {report.issues.length === 0 ? (
          <p className="mt-3 text-sm text-[#8f968f]">No warnings or errors detected.</p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {report.issues.map((issue) => (
              <div
                key={issue.id}
                className="flex items-start gap-3 rounded-lg border border-[#22262a] bg-[#0f1113] p-3 text-xs"
              >
                {issue.severity === 'error' ? (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                ) : issue.severity === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#aa88ff]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#eceee9]">{issue.code}</span>
                    {issue.messageId && (
                      <span className="rounded bg-[#1c1c1c] px-1.5 py-0.5 font-mono text-[10px] text-[#8f968f]">
                        msg: {issue.messageId}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[#b7bdb7]">{issue.message}</p>
                  {issue.rawSnippet && (
                    <pre className="mt-2 overflow-x-auto rounded bg-[#0a0a0a] p-2 font-mono text-[10px] text-[#8f968f]">
                      {issue.rawSnippet}
                    </pre>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
