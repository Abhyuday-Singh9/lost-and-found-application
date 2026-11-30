import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import FilterBar from '../components/FilterBar.jsx';
import ItemCard from '../components/ItemCard.jsx';
import Pagination from '../components/Pagination.jsx';

export default function Search() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const query = params.toString();

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setError('');
      api.get('/items', { params: Object.fromEntries(new URLSearchParams(query)) })
        .then((r) => !cancelled && setData(r.data))
        .catch((e) => !cancelled && (setError(errorMessage(e)), setData(null)));
    }, 250); // debounce typing
    return () => { cancelled = true; clearTimeout(t); };
  }, [query]);

  const update = (patch) => {
    if (patch === null) return setParams({});
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === '' || v == null ? next.delete(k) : next.set(k, String(v)));
    next.delete('page');
    setParams(next);
  };
  const page = Number(params.get('page') || 1);

  return (
    <>
      <h1>Browse</h1>
      <FilterBar params={params} onChange={update} />
      {error && <p className="error" role="alert">{error}</p>}
      {data && (
        <>
          <p className="muted">{data.total} result{data.total === 1 ? '' : 's'}</p>
          {data.items.length ? <div className="grid">{data.items.map((i) => <ItemCard key={i.id} item={i} />)}</div> : <p>No matches. Try fewer filters or a wider radius.</p>}
          <Pagination page={page} limit={data.limit} total={data.total} onPage={(p) => { const n = new URLSearchParams(params); n.set('page', p); setParams(n); window.scrollTo(0, 0); }} />
        </>
      )}
    </>
  );
}
