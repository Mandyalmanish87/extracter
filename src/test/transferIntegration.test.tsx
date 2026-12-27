import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import {
  EXTENSION_ACK_TYPE,
  EXTENSION_BRIDGE_VERSION,
  EXTENSION_MESSAGE_TYPE,
  resetSeenCaptureIds,
} from '../importers';

describe('EXTRACTER App — End-to-End Extension Payload Transfer Integration', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('imports a captured conversation arriving while App is on the default Dashboard screen, switches to Extraction Report, and emits ACK ok:true', async () => {
    const acks: Record<string, unknown>[] = [];
    const ackListener = (e: MessageEvent) => {
      if (e.data?.type === EXTENSION_ACK_TYPE) acks.push(e.data);
    };
    window.addEventListener('message', ackListener);

    render(<App />);
    expect(screen.getAllByText('EXTRACTER').length).toBeGreaterThanOrEqual(1);

    const payload = {
      protocolVersion: EXTENSION_BRIDGE_VERSION,
      type: EXTENSION_MESSAGE_TYPE,
      captureId: 'cap_e2e_001',
      sourceUrl: 'https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91',
      title: 'Live Shared Physics Chat',
      capturedAt: Date.now(),
      messages: [
        { id: 'u1', role: 'user', html: '<p>Explain Maxwell equations.</p>' },
        { id: 'a1', role: 'assistant', html: '<p>Four coupled vector calculus equations.</p>' },
      ],
    };

    window.dispatchEvent(
      new MessageEvent('message', {
        data: payload,
        source: window,
        origin: window.location.origin,
      })
    );

    await waitFor(() => {
      expect(screen.getByText('Extraction Report')).toBeInTheDocument();
    });
    expect(screen.getByText(/Imported "Live Shared Physics Chat" \(2 messages\)/i)).toBeInTheDocument();
    expect(acks.some((a) => a.captureId === 'cap_e2e_001' && a.ok === true && a.totalMessages === 2)).toBe(true);

    // Duplicate replay should NOT show an error toast
    window.dispatchEvent(
      new MessageEvent('message', {
        data: payload,
        source: window,
        origin: window.location.origin,
      })
    );
    await waitFor(() => {
      expect(acks.some((a) => a.captureId === 'cap_e2e_001' && a.duplicate === true)).toBe(true);
    });

    window.removeEventListener('message', ackListener);
  });

  it('rejects malformed payloads and sends ACK ok:false', async () => {
    const acks: Record<string, unknown>[] = [];
    const ackListener = (e: MessageEvent) => {
      if (e.data?.type === EXTENSION_ACK_TYPE) acks.push(e.data);
    };
    window.addEventListener('message', ackListener);

    render(<App />);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: EXTENSION_MESSAGE_TYPE,
          captureId: 'cap_bad_001',
          sourceUrl: 'https://evil.example.com/share/123',
        },
        source: window,
        origin: window.location.origin,
      })
    );

    await waitFor(() => {
      expect(acks.some((a) => a.captureId === 'cap_bad_001' && a.ok === false)).toBe(true);
    });
    expect(screen.getByText(/Rejected malformed Chrome extension capture payload/i)).toBeInTheDocument();

    window.removeEventListener('message', ackListener);
  });
});
