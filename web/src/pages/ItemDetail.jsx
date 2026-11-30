import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Circle, MapContainer, Marker, TileLayer } from 'react-leaflet';
import { api, errorMessage } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import PrivateImage from '../components/PrivateImage.jsx';
import StatusTimeline from '../components/StatusTimeline.jsx';
import MatchesPanel from '../components/MatchesPanel.jsx';

export default function ItemDetail() {
  const { id } = useParams();
  const { user, ready } = useAuth();
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');

  const load = () => api.get(`/items/${id}`).then((r) => setItem(r.data.item)).catch((e) => setError(errorMessage(e)));
  useEffect(() => { if (ready) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id, ready, user?.id]);

  if (error) return <p className="error" role="alert">{error} <Link to="/search">Back to browse</Link></p>;
  if (!item) return <p className="muted">Loading…</p>;

  const own = item.owner_view;
  const close = async () => {
    if (!confirm('Close this report? It will no longer appear in search.')) return;
    try { const r = await api.post(`/items/${id}/close`); setItem(r.data.item); } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <article className="detail">
      <div className="meta">
        <span className={`tag ${item.type}`}>{item.type === 'lost' ? 'Lost' : 'Found'}</span>
        <span className="tag neutral">{item.status.replace('_', ' ')}</span>
        <span className="muted">{item.category.name}</span>
      </div>
      <h1>{item.title}</h1>
      <p className="muted">Reported by <strong>{item.poster_alias}</strong> · {new Date(item.event_at).toLocaleString()} · expires {new Date(item.expires_at).toLocaleDateString()}</p>
      <p>{item.public_description}</p>
      {(item.color || item.brand) && <p className="muted">{[item.color, item.brand].filter(Boolean).join(' · ')}</p>}

      {(item.photos.length > 0 || (own && item.images.length > 0)) && (
        <div className="photos">
          {own
            ? item.images.map((im) => <PrivateImage key={im.id} src={im.private_url} alt="Item photo" />)
            : item.photos.map((p) => <img key={p.id} src={p.url} alt="Item" />)}
        </div>
      )}

      <h2>Approximate location</h2>
      {item.address_hint && <p>{item.address_hint}</p>}
      <MapContainer center={[item.location.lat, item.location.lng]} zoom={15} style={{ height: 280 }} scrollWheelZoom={false}>
        <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Circle center={[item.location.lat, item.location.lng]} radius={item.location.radius_m} pathOptions={{ color: item.type === 'lost' ? '#6b3fa0' : '#0e7c66', fillOpacity: 0.18 }} />
        {own && <Marker position={[item.exact_location.lat, item.exact_location.lng]} />}
      </MapContainer>
      <p className="muted small-text">The shaded area is deliberately blurred (about {item.location.radius_m} m).{own && ' The pin is the exact spot — only you can see it.'}</p>

      {!own && item.type === 'found' && (
        <div className="panel">
          <h2>Is this yours?</h2>
          <p>The finder set {item.question_count} verification question{item.question_count === 1 ? '' : 's'} that only the owner can answer.</p>
          {['active', 'claim_pending'].includes(item.status)
            ? (user
              ? <Link className="btn found" to={`/items/${item.id}/claim`}>Claim this item</Link>
              : <Link className="btn found" to="/login" state={{ from: `/items/${item.id}/claim` }}>Sign in to claim</Link>)
            : <p className="muted">This item is no longer open for claims.</p>}
        </div>
      )}

      {own && (
        <section className="panel owner">
          <h2>Only you can see this</h2>
          {item.private_notes && <p><strong>Private notes:</strong> {item.private_notes}</p>}
          {item.questions.length > 0 && (
            <>
              <h3>Verification questions</h3>
              <ol>{item.questions.map((q) => (
                <li key={q.id}>{q.question} <span className="muted">({q.answer_type.replace('_', ' ')})</span>
                  {q.expected_answer && <div>Answer: <code>{q.expected_answer}</code></div>}
                  {q.choices && <div className="muted">Choices: {q.choices.join(', ')}</div>}</li>
              ))}</ol>
            </>
          )}
          <StatusTimeline itemId={item.id} title="Progress" refreshKey={`${item.status}|${item.history.length}`} />
          {item.type === 'lost' && item.status === 'active' && <MatchesPanel itemId={item.id} />}
          {item.type === 'found' && <p><Link className="btn" to={`/items/${item.id}/claims`}>View claims on this item</Link></p>}
          {item.status === 'active' && <button className="ghost" onClick={close}>Close this report</button>}
        </section>
      )}
    </article>
  );
}
