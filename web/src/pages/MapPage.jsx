import { useState } from 'react';
import ItemsMap from '../components/ItemsMap.jsx';
import { useCategories } from '../components/FilterBar.jsx';

export default function MapPage() {
  const [type, setType] = useState('');
  const [category, setCategory] = useState('');
  const cats = useCategories();
  return (
    <>
      <h1>Map</h1>
      <div className="filters">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
          <option value="">Lost &amp; found</option><option value="lost">Lost</option><option value="found">Found</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="legend"><i className="dot lost" /> Lost <i className="dot found" /> Found</span>
      </div>
      <ItemsMap type={type} category={category} />
    </>
  );
}
