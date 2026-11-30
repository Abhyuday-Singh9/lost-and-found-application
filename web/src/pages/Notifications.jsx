import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { useRealtime } from '../realtime/RealtimeContext.jsx';

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function Settings() {
  const [prefs, setPrefs] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { api.get('/notifications/preferences').then((r) => setPrefs(r.data.preferences)).catch((e) => setMsg(errorMessage(e))); }, []);
  if (!prefs) return <p className="muted">{msg || 'Loading…'}</p>;

  const quiet = Boolean(prefs.quiet_start && prefs.quiet_end);
  const set = (patch) => { setMsg(''); setPrefs((p) => ({ ...p, ...patch })); };
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...prefs, timezone: quiet ? prefs.timezone || browserZone() : null };
      const r = await api.put('/notifications/preferences', body);
      setPrefs(r.data.preferences);
      setMsg('Saved.');
    } catch (err) { setMsg(errorMessage(err)); }
  };

  return (
    <form className="panel" onSubmit={save}>
      <h2>Settings</h2>
      <label className="inline"><input type="checkbox" checked={prefs.in_app} onChange={(e) => set({ in_app: e.target.checked })} /> Show notifications in the app</label>
      <label className="inline"><input type="checkbox" checked={prefs.email} onChange={(e) => set({ email: e.target.checked })} /> Email me when I am not online</label>
      <label className="inline">
        <input type="checkbox" checked={quiet} onChange={(e) => set(e.target.checked ? { quiet_start: '22:00', quiet_end: '07:00', timezone: browserZone() } : { quiet_start: null, quiet_end: null })} /> Quiet hours (no emails)
      </label>
      {quiet && (
        <div className="row wrap">
          <label>From <input type="time" value={prefs.quiet_start} onChange={(e) => set({ quiet_start: e.target.value })} /></label>
          <label>Until <input type="time" value={prefs.quiet_end} onChange={(e) => set({ quiet_end: e.target.value })} /></label>
          <span className="muted small-text">Time zone: {prefs.timezone || browserZone()}</span>
        </div>
      )}
      <p className="muted small-text">Emails only say that something happened, never who or what. Quiet hours apply to email, not to this inbox.</p>
      <button className="btn">Save settings</button> {msg && <span role="status">{msg}</span>}
    </form>
  );
}

export default function Notifications() {
  const nav = useNavigate();
  const { socket, setUnread } = useRealtime();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => api.get('/notifications').then((r) => { setItems(r.data.notifications); setUnread(r.data.unread_count); }).catch((e) => setError(errorMessage(e))), [setUnread]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const onNew = (p) => setItems((cur) => (cur && !cur.some((n) => n.id === p.notification.id) ? [p.notification, ...cur] : cur));
    socket.on('notification:new', onNew);
    socket.on('notification:read', load); // another tab changed things
    return () => { socket.off('notification:new', onNew); socket.off('notification:read', load); };
  }, [socket, load]);

  const open = async (n) => {
    try { if (!n.read) { const r = await api.post(`/notifications/${n.id}/read`); setUnread(r.data.unread_count); } } catch { /* navigating anyway */ }
    if (n.data?.claim_id) nav(`/claims/${n.data.claim_id}`);
    else if (n.type === 'match.new') nav('/matches');
    else if (n.data?.item_id) nav(`/items/${n.data.item_id}`);
    else load();
  };
  const readAll = async () => { try { await api.post('/notifications/read-all'); setUnread(0); load(); } catch (e) { setError(errorMessage(e)); } };

  return (
    <>
      <div className="row between"><h1>Notifications</h1>{items?.some((n) => !n.read) && <button className="ghost" onClick={readAll}>Mark all read</button>}</div>
      {error && <p className="error" role="alert">{error}</p>}
      {items && !items.length && <p className="muted">Nothing yet. You will see claim updates, new messages and possible matches here.</p>}
      <ul className="notif-list">
        {(items || []).map((n) => (
          <li key={n.id} className={n.read ? 'read' : 'unread'}>
            <button className="notif" onClick={() => open(n)}>
              <strong>{n.title}</strong>
              {n.body && <span>{n.body}</span>}
              <span className="muted small-text">{new Date(n.created_at).toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
      <Settings />
    </>
  );
}
