import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import MatchList from '../components/MatchList.jsx';

export default function Matches() {
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/matches/mine').then((r) => setMatches(r.data.matches)).catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <>
      <h1>Possible matches</h1>
      <p className="muted">Found items that look like something you reported lost. Strongest first.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {matches && !matches.length && <p>No matches yet. We compare every new found item with your open lost reports. <Link to="/report/lost">Report something lost</Link></p>}
      {matches && matches.length > 0 && <MatchList matches={matches} onChange={setMatches} showLost />}
    </>
  );
}
