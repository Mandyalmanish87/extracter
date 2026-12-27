/**
 * EXTRACTER Chrome Extension — Reliable Local App Content Script Bridge
 *
 * Injected into https://extracter-mu.vercel.app/*, http://127.0.0.1:5173/* and http://localhost:5173/*.
 * Guarantees delivery whether the EXTRACTER tab was already open OR newly opened:
 *   1. Responds to EXTRACTER_EXTENSION_PING with PONG + delivers pendingCapture.
 *   2. Proactively checks pendingCapture on load and retries once after 600ms
 *      in case React finishes mounting after document_idle.
 *   3. Clears pendingCapture ONLY after EXTRACTER sends ACK with ok: true.
 */
(function extracterAppBridge() {
  const ALLOWED_ORIGINS = new Set([
    'https://extracter-mu.vercel.app',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
  ]);
  if (!ALLOWED_ORIGINS.has(window.location.origin)) return;

  const targetOrigin = window.location.origin;
  const ackedIds = new Set();

  function postToApp(msg) {
    window.postMessage(msg, targetOrigin);
  }

  function deliverPendingIfAny() {
    chrome.runtime.sendMessage({ type: 'EXTRACTER_GET_PENDING_CAPTURE' }, (res) => {
      if (chrome.runtime.lastError || !res?.ok || !res.payload) return;
      const capId = res.payload.captureId;
      if (capId && ackedIds.has(capId)) return;
      postToApp(res.payload);
      chrome.runtime.sendMessage({
        type: 'EXTRACTER_RECORD_STAGE',
        patch: { tabConnected: true, delivered: true },
      });
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== targetOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'EXTRACTER_EXTENSION_PING') {
      postToApp({
        type: 'EXTRACTER_EXTENSION_PONG',
        extensionVersion: '1.0.0',
        protocolVersion: '1.0.0',
      });
      chrome.runtime.sendMessage({
        type: 'EXTRACTER_RECORD_STAGE',
        patch: { tabConnected: true },
      });
      deliverPendingIfAny();
    }

    if (data.type === 'EXTRACTER_CAPTURE_ACK' && data.captureId) {
      if (data.ok) {
        ackedIds.add(data.captureId);
        chrome.runtime.sendMessage({
          type: 'EXTRACTER_CLEAR_PENDING_CAPTURE',
          captureId: data.captureId,
          title: data.title,
          totalMessages: data.totalMessages,
          duplicate: Boolean(data.duplicate),
        });
      } else {
        chrome.runtime.sendMessage({
          type: 'EXTRACTER_RECORD_STAGE',
          patch: { imported: false, error: data.error || 'EXTRACTER rejected the payload.' },
        });
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'EXTRACTER_DELIVER_CAPTURE' && message.payload) {
      postToApp(message.payload);
      chrome.runtime.sendMessage({
        type: 'EXTRACTER_RECORD_STAGE',
        patch: { tabConnected: true, delivered: true },
      });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Announce presence immediately and deliver any queued capture
  postToApp({
    type: 'EXTRACTER_EXTENSION_PONG',
    extensionVersion: '1.0.0',
    protocolVersion: '1.0.0',
  });
  deliverPendingIfAny();
  setTimeout(deliverPendingIfAny, 600);
})();
