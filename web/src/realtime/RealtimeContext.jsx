import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getAccessToken, refreshSession } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const RealtimeContext = createContext({ socket: null, connected: false, unread: 0, setUnread: () => {}, syncUnread: () => {} });
export const useRealtime = () => useContext(RealtimeContext);

// One socket per signed-in user. The access token is short-lived, so the server drops the connection when it
// runs out; we then refresh the token (the httpOnly cookie does that) and reconnect with the new one.
export function RealtimeProvider({ children }) {
  const { user } = useAuth();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [unread, setUnread] = useState(0);

  const syncUnread = useCallback(
    () => api.get('/notifications', { params: { limit: 1 } }).then((r) => setUnread(r.data.unread_count)).catch(() => {}),
    [],
  );

  const userId = user?.id;
  useEffect(() => {
    if (!userId) {
      setSocket(null); setConnected(false); setUnread(0);
      return undefined;
    }
    const s = io({ auth: (cb) => cb({ token: getAccessToken() }), reconnectionDelayMax: 10000 });

    const reconnectWithFreshToken = () => refreshSession().then(() => s.connect()).catch(() => {});
    s.on('connect', () => { setConnected(true); syncUnread(); }); // after any (re)connect, catch up on missed notifications
    s.on('disconnect', (reason) => {
      setConnected(false);
      if (reason === 'io server disconnect') reconnectWithFreshToken(); // token expired (or we were cut off)
    });
    s.on('connect_error', (err) => {
      if (err.message === 'TOKEN_INVALID' || err.message === 'UNAUTHORIZED') reconnectWithFreshToken();
      // ACCOUNT_RESTRICTED: do not retry
    });
    s.on('notification:new', (p) => setUnread(p.unread_count));
    s.on('notification:read', (p) => setUnread(p.unread_count));
    setSocket(s);
    return () => { s.close(); };
  }, [userId, syncUnread]);

  const value = useMemo(() => ({ socket, connected, unread, setUnread, syncUnread }), [socket, connected, unread, syncUnread]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
