import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import ItemCard from '../components/ItemCard.jsx';

export default function MyItems() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/items/mine').then((r) => setItems(r.data.items)).catch((e) => setError(errorMessage(e))); }, []);
  return (
    <>
      <h1>My items</h1>
      {error && <p className="error">{error}</p>}
      {items && !items.length && <p>You have not reported anything yet. <Link to="/report/lost">Report a lost item</Link> or <Link to="/report/found">a found item</Link>.</p>}
      {items && <div className="grid">{items.map((i) => <ItemCard key={i.id} item={i} />)}</div>}
    </>
  );
}
