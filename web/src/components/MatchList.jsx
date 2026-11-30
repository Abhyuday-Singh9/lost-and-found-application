import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { CLAIMANT_STATUS, CONFIDENCE, MATCH_REASONS } from '../claimLabels.js';

/**
 * Suggestions for the owner of a lost report (GET /items/:id/matches or /matches/mine). Each one is the found item's normal
 * PUBLIC view plus a confidence band and generic reasons. Proving ownership still happens through the verification
 * questions: a match is only a pointer. `showLost` adds the lost report's title (overview page); `lostItemId` pre-selects the report on the claim form.
 */
export default function MatchList({ matches, onChange, showLost = false, lostItemId = null }) {
  const [error, setError] = useState('');

  const viewed = (m) => { if (m.is_new) api.post(`/matches/${m.id}/viewed`).catch(() => {}); };
  const dismiss = async (m) => {
    if (!confirm('Hide this suggestion? It will not come back.')) return;
    try { await api.post(`/matches/${m.id}/dismiss`); onChange((list) => list.filter((x) => x.id !== m.id)); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="match-list">
        {matches.map((m) => {
          const it = m.found_item;
          const photo = it.photos?.[0]?.url;
          const open = ['active', 'claim_pending'].includes(it.status);
          return (
            <li key={m.id} className={`match conf-${m.confidence}`}>
              <div className="thumb">{photo ? <img src={photo} alt="" loading="lazy" /> : <span className="ph">{it.category.name}</span>}</div>
              <div className="match-body">
                <div className="meta">
                  <span className={`tag conf-${m.confidence}`}>{CONFIDENCE[m.confidence]}</span>
                  {m.is_new && <span className="tag neutral">New</span>}
                  {m.distance_km !== null && <span className="muted small-text">about {m.distance_km} km from where you lost it</span>}
                </div>
                {showLost && m.lost_item && <p className="muted small-text">For your report: <Link to={`/items/${m.lost_item.id}`}>{m.lost_item.title}</Link></p>}
                <h3><Link to={`/items/${it.id}`} onClick={() => viewed(m)}>{it.title}</Link></h3>
                <p className="muted clamp">{it.public_description}</p>
                <ul className="reasons">{m.reasons.map((r) => <li key={r}>{MATCH_REASONS[r] || r}</li>)}</ul>
                <div className="row wrap">
                  {m.my_claim
                    ? <Link className="btn" to={`/claims/${m.my_claim.id}`}>Your claim: {CLAIMANT_STATUS[m.my_claim.status] || m.my_claim.status}</Link>
                    : open && <Link className="btn found" to={`/items/${it.id}/claim${(m.lost_item?.id || lostItemId) ? `?lost=${m.lost_item?.id || lostItemId}` : ''}`} onClick={() => viewed(m)}>This is mine</Link>}
                  <Link className="ghost" to={`/items/${it.id}`} onClick={() => viewed(m)}>Look closer</Link>
                  <button className="ghost" onClick={() => dismiss(m)}>Not mine</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
