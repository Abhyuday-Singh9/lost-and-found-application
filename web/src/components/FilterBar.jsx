import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import LocationPicker from './LocationPicker.jsx';

export function useCategories() {
  const [cats, setCats] = useState([]);
  useEffect(() => { api.get('/categories').then((r) => setCats(r.data.categories)).catch(() => {}); }, []);
  return cats;
}

/** Controlled by URL search params so filters are shareable and survive refresh. */
export default function FilterBar({ params, onChange }) {
  const cats = useCategories();
  const [showPicker, setShowPicker] = useState(false);
  const [gpsMsg, setGpsMsg] = useState('');
  const get = (k) => params.get(k) || '';
  const set = (patch) => onChange(patch);
  const hasGeo = get('lat') && get('lng');

  const useGps = () => {
    setGpsMsg('');
    if (!navigator.geolocation) { setShowPicker(true); return setGpsMsg('GPS unavailable. Drop a pin instead.'); }
    navigator.geolocation.getCurrentPosition(
      (p) => set({ lat: p.coords.latitude.toFixed(5), lng: p.coords.longitude.toFixed(5), radius_km: get('radius_km') || '10', sort: 'nearest' }),
      () => { setShowPicker(true); setGpsMsg('Location denied. Drop a pin on the map to search near a place.'); },
      { timeout: 8000 },
    );
  };

  return (
    <form className="filters" onSubmit={(e) => e.preventDefault()}>
      <input type="search" placeholder="Search (e.g. black wallet)" value={get('q')} onChange={(e) => set({ q: e.target.value, sort: e.target.value && !get('sort') ? 'relevance' : get('sort') })} aria-label="Search" />
      <select value={get('type')} onChange={(e) => set({ type: e.target.value })} aria-label="Type">
        <option value="">Lost &amp; found</option><option value="lost">Lost</option><option value="found">Found</option>
      </select>
      <select value={get('category')} onChange={(e) => set({ category: e.target.value })} aria-label="Category">
        <option value="">All categories</option>
        {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <input placeholder="Colour" value={get('color')} onChange={(e) => set({ color: e.target.value })} aria-label="Colour" />
      <input placeholder="Brand" value={get('brand')} onChange={(e) => set({ brand: e.target.value })} aria-label="Brand" />
      <label className="inline">From <input type="date" value={get('date_from')} onChange={(e) => set({ date_from: e.target.value })} /></label>
      <label className="inline">To <input type="date" value={get('date_to')} onChange={(e) => set({ date_to: e.target.value })} /></label>
      <select value={get('sort')} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort">
        <option value="">Newest</option>
        <option value="nearest" disabled={!hasGeo}>Nearest</option>
        <option value="relevance" disabled={!get('q')}>Best match</option>
      </select>
      <div className="row wrap">
        <button type="button" className="ghost" onClick={useGps}>Near me</button>
        <button type="button" className="ghost" onClick={() => setShowPicker((s) => !s)}>{showPicker ? 'Hide map' : 'Pick a place'}</button>
        {hasGeo && (
          <>
            <label className="inline">Within
              <select value={get('radius_km') || '10'} onChange={(e) => set({ radius_km: e.target.value })}>
                {[1, 2, 5, 10, 25, 50, 100].map((r) => <option key={r} value={r}>{r} km</option>)}
              </select>
            </label>
            <button type="button" className="ghost" onClick={() => set({ lat: '', lng: '', radius_km: '', sort: get('sort') === 'nearest' ? '' : get('sort') })}>Clear place</button>
          </>
        )}
        <button type="button" className="linklike" onClick={() => onChange(null)}>Reset all</button>
      </div>
      {gpsMsg && <p className="hint">{gpsMsg}</p>}
      {showPicker && (
        <LocationPicker height={240} value={hasGeo ? { lat: Number(get('lat')), lng: Number(get('lng')) } : null}
          onChange={(p) => set({ lat: p.lat, lng: p.lng, radius_km: get('radius_km') || '10', sort: 'nearest' })} />
      )}
    </form>
  );
}
