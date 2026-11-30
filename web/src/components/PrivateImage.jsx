import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Private photos need the Authorization header, so they are fetched as blobs (an <img src> cannot send it).
export default function PrivateImage({ src, alt = '' }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let revoked = false; let objectUrl;
    api.get(src.replace(/^\/api/, ''), { responseType: 'blob' })
      .then((r) => { if (!revoked) { objectUrl = URL.createObjectURL(r.data); setUrl(objectUrl); } })
      .catch(() => {});
    return () => { revoked = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src]);
  return url ? <img src={url} alt={alt} /> : <div className="ph">…</div>;
}
