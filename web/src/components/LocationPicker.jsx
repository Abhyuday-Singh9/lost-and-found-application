import { useEffect, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { IMPHAL } from '../leafletSetup.js';

function ClickToPlace({ onChange }) {
  useMapEvents({ click: (e) => onChange({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) }) });
  return null;
}
function Recenter({ value }) {
  const map = useMap();
  useEffect(() => {
    if (value) map.setView([value.lat, value.lng], Math.max(map.getZoom(), 15));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/** Click/drag a pin, use GPS, or search an address. GPS denial just shows a hint: manual pin always works. */
export default function LocationPicker({ value, onChange, height = 320 }) {
  const [hint, setHint] = useState('');
  const [query, setQuery] = useState('');
  const [recenterKey, setRecenterKey] = useState(0);

  const useGps = () => {
    setHint('');
    if (!navigator.geolocation) return setHint('GPS is not available. Click the map to drop a pin.');
    navigator.geolocation.getCurrentPosition(
      (p) => { onChange({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }); setRecenterKey((k) => k + 1); },
      () => setHint('Location permission denied or unavailable. Click the map to drop a pin instead.'),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const searchAddress = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    setHint('');
    try {
      // Nominatim usage policy: user-triggered, one request per submit (no typeahead).
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`);
      const [hit] = await r.json();
      if (!hit) return setHint('No match. Try a landmark or click the map.');
      onChange({ lat: Number(Number(hit.lat).toFixed(6)), lng: Number(Number(hit.lon).toFixed(6)) });
      setRecenterKey((k) => k + 1);
    } catch { setHint('Address search failed. Click the map to drop a pin.'); }
  };

  return (
    <div className="picker">
      <div className="picker-bar">
        <form onSubmit={searchAddress} className="row">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search an address or landmark" aria-label="Search address" />
          <button className="ghost" type="submit">Search</button>
        </form>
        <button className="ghost" type="button" onClick={useGps}>Use my location</button>
      </div>
      {hint && <p className="hint">{hint}</p>}
      <MapContainer center={value ? [value.lat, value.lng] : IMPHAL} zoom={value ? 15 : 12} style={{ height }} scrollWheelZoom>
        <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <ClickToPlace onChange={onChange} />
        {recenterKey > 0 && <Recenter key={recenterKey} value={value} />}
        {value && (
          <Marker position={[value.lat, value.lng]} draggable eventHandlers={{ dragend: (e) => { const p = e.target.getLatLng(); onChange({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }); } }} />
        )}
      </MapContainer>
      <p className="muted small-text">
        {value ? `Pinned: ${value.lat}, ${value.lng}. ` : 'Click the map to place a pin. '}
        Other people will only see an approximate area (about 300 m), never this exact spot.
      </p>
    </div>
  );
}
