import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import ItemCard from '../components/ItemCard.jsx';

export default function Home() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.get('/items', { params: { limit: 6 } })
      .then((r) => { if (!cancelled) setItems(r.data.items); })
      .catch((e) => { if (!cancelled) setError(errorMessage(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-copy">
          <p className="eyebrow"><span className="eyebrow-mark" /> A neighbourhood lost &amp; found for Imphal</p>
          <h1>Let’s get it back to the person who misses it.</h1>
          <p className="home-intro">
            Lost something, or picked something up? Share a few details and help make the right connection.
          </p>
          <div className="home-actions">
            <Link className="btn lost" to="/report/lost">I lost something <span aria-hidden="true">→</span></Link>
            <Link className="btn found" to="/report/found">I found something <span aria-hidden="true">→</span></Link>
          </div>
          <p className="privacy-note">
            <span className="privacy-mark" aria-hidden="true">✓</span>
            Exact locations stay private; reports only show an approximate area.
          </p>
        </div>

        <aside className="home-guide" aria-label="How Lost and Found works">
          <div className="guide-top">
            <span className="guide-kicker">A little help goes a long way</span>
            <span className="guide-doodle" aria-hidden="true">
              <svg viewBox="0 0 72 56" fill="none">
                <path d="M8 43C19 43 18 12 35 12s12 29 28 29" stroke="currentColor" strokeWidth="2" strokeDasharray="3 5" strokeLinecap="round" />
                <circle cx="8" cy="43" r="5" fill="#c66b4b" />
                <circle cx="35" cy="12" r="5" fill="#2f7461" />
                <circle cx="63" cy="41" r="5" fill="#c66b4b" />
              </svg>
            </span>
          </div>
          <h2>Here’s how it works.</h2>
          <ol className="guide-steps">
            <li>
              <span className="guide-number">01</span>
              <span><strong>Post the details</strong><small>Share what went missing or what you found.</small></span>
            </li>
            <li>
              <span className="guide-number">02</span>
              <span><strong>Check possible matches</strong><small>Compare reports while exact locations stay private.</small></span>
            </li>
            <li>
              <span className="guide-number">03</span>
              <span><strong>Return it with care</strong><small>Failed claim attempts are filtered before the finder reviews them.</small></span>
            </li>
          </ol>
          <Link className="guide-link" to="/search">See what’s been reported <span aria-hidden="true">↗</span></Link>
        </aside>
      </section>

      <section className="recent-section" aria-labelledby="recent-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">From around the neighbourhood</p>
            <h2 id="recent-heading">Recently reported</h2>
          </div>
          <Link className="text-link" to="/search">Browse all reports <span aria-hidden="true">→</span></Link>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {loading ? (
          <p className="empty-note">Loading recent reports…</p>
        ) : items.length ? (
          <div className="grid">{items.map((item) => <ItemCard key={item.id} item={item} />)}</div>
        ) : (
          <div className="empty-note">
            <p>{error ? 'Recent reports are unavailable right now.' : 'No reports just yet.'}</p>
            {!error && <p>Be the first to post and give a missing item a way home.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
