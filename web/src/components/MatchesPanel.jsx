import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client.js';
import MatchList from './MatchList.jsx';

/** Owner-only panel on a lost report: found items that may be it. Fetches GET /items/:id/matches. */
export default function MatchesPanel({ itemId }) {
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api.get(`/items/${itemId}/matches`)
      .then((r) => { if (alive) setMatches(r.data.matches); })
      .catch((e) => { if (alive) setError(errorMessage(e)); });
    return () => { alive = false; };
  }, [itemId]);

  if (error) return <p className="muted small-text">Suggestions are not available right now.</p>;
  if (!matches) return <p className="muted small-text">Looking for matches…</p>;
  return (
    <section aria-label="Possible matches">
      <h2>Possible matches</h2>
      {!matches.length
        ? <p className="muted">Nothing yet. We check every new found item against your report and will notify you when something fits.</p>
        : <MatchList matches={matches} onChange={setMatches} lostItemId={itemId} />}
      <p className="muted small-text">Suggestions are pointers only. You still prove it is yours by answering the finder&rsquo;s questions.</p>
    </section>
  );
}
