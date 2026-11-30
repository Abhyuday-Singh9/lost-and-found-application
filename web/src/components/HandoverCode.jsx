import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client.js';

/**
 * The claimant's one-time code + QR. Fetched from the server each time (it is never kept anywhere else) and shown
 * only to the claimant: the endpoint answers 403/404 for everyone else. `version` (the issue time) refetches after a re-issue.
 */
export default function HandoverCode({ claimId, version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    api.get(`/claims/${claimId}/handover/code`)
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(errorMessage(e)); });
    return () => { alive = false; };
  }, [claimId, version]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Getting your code…</p>;

  const spaced = `${data.code.slice(0, 3)} ${data.code.slice(3)}`;
  // An <img> can never run scripts, so the server-made SVG is safe to embed as a data URI.
  const qr = `data:image/svg+xml;utf8,${encodeURIComponent(data.qr_svg)}`;
  return (
    <div className="code-box">
      <p className="muted small-text">Your one-time handover code</p>
      <p className="code-digits" aria-label={`Code: ${data.code.split('').join(' ')}`}>{spaced}</p>
      <img className="qr" src={qr} alt="QR code containing the same handover code" width="176" height="176" />
      <p className="small-text">Valid until {new Date(data.expires_at).toLocaleString()}.</p>
      <p className="hint small-text">Show this to the finder <strong>in person</strong>, when you have the item in your hands. Do not send it in chat or to anyone else: whoever holds it can complete the handover.</p>
    </div>
  );
}
