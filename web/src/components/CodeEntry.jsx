import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api/client.js';

const SCAN_SUPPORTED = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

// Camera scan of the claimant's QR (Chromium browsers). Only a QR that points at THIS claim is accepted.
function Scanner({ claimId, onCode, onClose }) {
  const video = useRef(null);
  const [err, setErr] = useState('');
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    let stream = null;
    let stopped = false;
    let timer = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const tick = async () => {
          if (stopped) return;
          try {
            const found = await detector.detect(video.current);
            const raw = found[0]?.rawValue || '';
            if (raw) {
              const m = /\/claims\/([0-9a-f-]{36})#code=(\d{6})$/i.exec(raw);
              if (m && m[1] === claimId) { onCodeRef.current(m[2]); return; }
              setErr('That QR code belongs to a different handover.');
            }
          } catch { /* keep scanning */ }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch {
        setErr('Could not open the camera. Type the code instead.');
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [claimId]);

  return (
    <div className="scanner">
      <video ref={video} muted playsInline />
      {err && <p className="warn" role="status">{err}</p>}
      <button type="button" className="ghost" onClick={onClose}>Close camera</button>
    </div>
  );
}

/** The finder types (or scans) the claimant's code at the meeting. A QR link opened from a phone camera pre-fills it. */
export default function CodeEntry({ claimId, attemptsLeft, onDone, onReload }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);

  // Opened from the QR (a plain camera app): /claims/:id#code=123456. Pre-fill only; the finder still presses the button.
  useEffect(() => {
    const m = /^#code=(\d{6})$/.exec(window.location.hash);
    if (m) {
      setCode(m[1]);
      window.history.replaceState(null, '', window.location.pathname + window.location.search); // keep it out of the history
    }
  }, []);

  const scanned = useCallback((c) => { setCode(c); setScanning(false); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.post(`/claims/${claimId}/handover/verify`, { code });
      onDone(r.data);
    } catch (err) {
      const d = err.response?.data?.error?.details;
      setError(`${errorMessage(err)}${d && typeof d.attempts_left === 'number' && !d.locked ? ` ${d.attempts_left} ${d.attempts_left === 1 ? 'try' : 'tries'} left.` : ''}`);
      setCode('');
      await onReload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="code-entry">
      <label>Enter the claimant's code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d\s-]/g, '').slice(0, 7))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123 456"
          aria-describedby="code-help"
          required
        />
      </label>
      <p id="code-help" className="muted small-text">Ask to see the code only when the claimant is in front of you. {attemptsLeft} {attemptsLeft === 1 ? 'try' : 'tries'} left before it locks.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row wrap">
        <button className="btn found" disabled={busy || code.replace(/\D/g, '').length !== 6}>Confirm handover</button>
        {SCAN_SUPPORTED && !scanning && <button type="button" className="ghost" onClick={() => setScanning(true)}>Scan QR code</button>}
      </div>
      {scanning && <Scanner claimId={claimId} onCode={scanned} onClose={() => setScanning(false)} />}
    </form>
  );
}
