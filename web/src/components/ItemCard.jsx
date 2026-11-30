import { Link } from 'react-router-dom';

export const TYPE_LABEL = { lost: 'Lost', found: 'Found' };

export default function ItemCard({ item }) {
  const photo = item.photos?.[0]?.url;
  return (
    <Link to={`/items/${item.id}`} className={`card item type-${item.type}`}>
      <div className="thumb">{photo ? <img src={photo} alt="" loading="lazy" /> : <span className="ph">{item.category.name}</span>}</div>
      <div className="body">
        <div className="meta">
          <span className={`tag ${item.type}`}>{TYPE_LABEL[item.type]}</span>
          {item.status !== 'active' && <span className="tag neutral">{item.status.replace('_', ' ')}</span>}
          {item.distance_km !== undefined && <span className="muted">{item.distance_km} km</span>}
        </div>
        <h3>{item.title}</h3>
        <p className="muted clamp">{item.public_description}</p>
        <p className="small-text muted">
          {item.category.name} · {new Date(item.event_at).toLocaleDateString()}
          {item.address_hint ? ` · ${item.address_hint}` : ''}
        </p>
      </div>
    </Link>
  );
}
