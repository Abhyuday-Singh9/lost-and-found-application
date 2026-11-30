import { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { IMPHAL, pinIcon } from '../leafletSetup.js';

const CIRCLE_ZOOM = 14; // zoomed out => clustered pins, zoomed in => the real ~300 m uncertainty circles

function Loader({ filters, onPoints, onZoom }) {
  const map = useMap();
  const timer = useRef(null);
  const load = useCallback(() => {
    const b = map.getBounds();
    const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(5)).join(',');
    api.get('/items/map', { params: { bbox, ...filters } }).then((r) => onPoints(r.data)).catch(() => {});
  }, [map, filters, onPoints]);

  useEffect(() => { onZoom(map.getZoom()); load(); }, [load, map, onZoom]);
  useMapEvents({
    moveend() { onZoom(map.getZoom()); clearTimeout(timer.current); timer.current = setTimeout(load, 300); },
  });
  return null;
}

export default function ItemsMap({ type, category, height = '70vh' }) {
  const [data, setData] = useState({ points: [], truncated: false });
  const [zoom, setZoom] = useState(12);
  const filters = { ...(type ? { type } : {}), ...(category ? { category } : {}) };
  const key = JSON.stringify(filters);

  const popup = (p) => (
    <Popup>
      <strong>{p.title}</strong><br />
      {p.type === 'lost' ? 'Lost' : 'Found'} · {new Date(p.event_at).toLocaleDateString()}<br />
      <Link to={`/items/${p.id}`}>Details</Link>
    </Popup>
  );

  return (
    <div>
      <MapContainer center={IMPHAL} zoom={12} style={{ height }} scrollWheelZoom>
        <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Loader key={key} filters={filters} onPoints={setData} onZoom={setZoom} />
        {zoom < CIRCLE_ZOOM ? (
          <MarkerClusterGroup chunkedLoading>
            {data.points.map((p) => <Marker key={p.id} position={[p.lat, p.lng]} icon={pinIcon(p.type)}>{popup(p)}</Marker>)}
          </MarkerClusterGroup>
        ) : (
          data.points.map((p) => (
            <Circle key={p.id} center={[p.lat, p.lng]} radius={p.radius_m}
              pathOptions={{ color: p.type === 'lost' ? '#6b3fa0' : '#0e7c66', fillOpacity: 0.18, weight: 2 }}>
              {popup(p)}
            </Circle>
          ))
        )}
      </MapContainer>
      <p className="muted small-text">
        Areas are approximate (about 300 m) to protect privacy.
        {data.truncated && ' Too many results here: zoom in or add filters to see them all.'}
      </p>
    </div>
  );
}
