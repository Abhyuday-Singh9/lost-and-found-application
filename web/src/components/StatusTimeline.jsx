import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client.js';

const STATE_TEXT = { done: 'completed', current: 'current step', upcoming: 'still to come' };

/**
 * The item's journey, built by the server from item_status_history (GET /items/:id/timeline).
 * The owner sees every transition; a claimant sees only the milestones of their own claim.
 * `refreshKey` re-fetches (pass anything that changes when the claim/item changes).
 */
export default function StatusTimeline({ itemId, refreshKey = '', title = 'Progress' }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api.get(`/items/${itemId}/timeline`)
      .then((r) => { if (alive) { setData(r.data); setError(''); } })
      .catch((e) => { if (alive) setError(errorMessage(e)); });
    return () => { alive = false; };
  }, [itemId, refreshKey]);

  if (error) return <p className="muted small-text">Progress is not available right now.</p>;
  if (!data) return <p className="muted small-text">Loading progress…</p>;
  return (
    <section className="timeline-wrap" aria-label={title}>
      <h2>{title}</h2>
      <ol className="timeline">
        {data.steps.map((s, i) => (
          <li key={`${s.key}-${i}`} className={`tl-${s.state}`} aria-current={s.state === 'current' ? 'step' : undefined}>
            <span className="tl-dot" aria-hidden="true" />
            <div className="tl-body">
              <strong>{s.label}</strong> <span className="sr-only">({STATE_TEXT[s.state]})</span>
              {s.at && <time dateTime={new Date(s.at).toISOString()} className="muted small-text"> · {new Date(s.at).toLocaleString()}</time>}
              {s.note && <div className="muted small-text">{s.note}</div>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
