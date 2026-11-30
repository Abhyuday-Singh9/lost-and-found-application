import L from 'leaflet';
import icon from 'leaflet/dist/images/marker-icon.png';
import icon2x from 'leaflet/dist/images/marker-icon-2x.png';
import shadow from 'leaflet/dist/images/marker-shadow.png';

// Vite does not rewrite Leaflet's default icon URLs; point them at the bundled assets.
L.Icon.Default.mergeOptions({ iconUrl: icon, iconRetinaUrl: icon2x, shadowUrl: shadow });

export const IMPHAL = [24.817, 93.9368]; // default map centre
export const pinIcon = (type) =>
  L.divIcon({ className: `pin pin-${type}`, iconSize: [18, 18], iconAnchor: [9, 9] });
