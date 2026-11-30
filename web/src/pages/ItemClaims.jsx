import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { FINDER_STATUS } from '../claimLabels.js';

export default function ItemClaims() {
  const { id } = useParams();
  const [claims, setClaims] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(`/items/${id}/claims`).then((r) => setClaims(r.data.claims)).catch((e) => setError(errorMessage(e))); }, [id]);

  return (
    <>
      <p className="muted"><Link to={`/items/${id}`}>← Back to the item</Link></p>
      <h1>Claims on your found item</h1>
      <p className="muted">People appear by alias only. Attempts that failed the first check are not shown to you.</p>
      {error && <p className="error">{error}</p>}
      {claims && !claims.length && <p>No one has passed the first check yet.</p>}
      <ul className="claim-list">
        {(claims || []).map((c) => (
          <li key={c.id} className="panel">
            <div className="meta">
              <span className={`tag claim-${c.status}`}>{FINDER_STATUS[c.status] || c.status}</span>
              {c.auto_score !== null && <span className="muted">Auto-check: {c.auto_score}%</span>}
              <span className="muted">{new Date(c.created_at).toLocaleString()}</span>
            </div>
            <h3><Link to={`/claims/${c.id}`}>Claim by {c.claimant_alias}</Link></h3>
          </li>
        ))}
      </ul>
    </>
  );
}
