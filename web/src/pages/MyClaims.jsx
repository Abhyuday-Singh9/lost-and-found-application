import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { CLAIMANT_STATUS } from '../claimLabels.js';

export default function MyClaims() {
  const [claims, setClaims] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/claims/mine').then((r) => setClaims(r.data.claims)).catch((e) => setError(errorMessage(e))); }, []);

  return (
    <>
      <h1>My claims</h1>
      {error && <p className="error">{error}</p>}
      {claims && !claims.length && <p>You have not claimed anything yet. <Link to="/search?type=found">Browse found items</Link>.</p>}
      <ul className="claim-list">
        {(claims || []).map((c) => (
          <li key={c.id} className="panel">
            <div className="meta">
              <span className={`tag claim-${c.status}`}>{CLAIMANT_STATUS[c.status] || c.status}</span>
              <span className="muted">Attempt {c.attempt_no} of {c.max_attempts}</span>
              <span className="muted">{new Date(c.created_at).toLocaleDateString()}</span>
            </div>
            <h3><Link to={`/claims/${c.id}`}>{c.item.title}</Link></h3>
            <p className="muted small-text">Finder: {c.finder_alias}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
