import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api/client.js';
import { useRealtime } from '../realtime/RealtimeContext.jsx';
import { looksLikeContactInfo } from '../contactCheck.js';

const MAX = 1000;
const upsert = (list, msg) => {
  const i = list.findIndex((m) => m.id === msg.id);
  if (i >= 0) { const copy = list.slice(); copy[i] = msg; return copy; }
  return [...list, msg].sort((a, b) => (typeof a.id === 'number' && typeof b.id === 'number' ? a.id - b.id : 0));
};

// Live chat for one claim. Messages are saved by the server first, then pushed; if the socket is down it falls
// back to plain HTTP, and after any reconnect it fetches whatever it missed (after_id).
export default function ChatPanel({ claimId, role }) {
  const { socket, connected } = useRealtime();
  const [messages, setMessages] = useState([]);
  const [status, setStatus] = useState(null); // conversation status: open | closed | null
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [notice, setNotice] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const lastId = useRef(0);
  const lastRead = useRef(0);
  const lastTypingSent = useRef(0);
  const typingTimer = useRef(null);
  const endRef = useRef(null);

  const numericMax = (list) => list.reduce((m, x) => (typeof x.id === 'number' && x.id > m ? x.id : m), 0);
  const merge = useCallback((incoming) => {
    setMessages((cur) => { const next = incoming.reduce(upsert, cur); lastId.current = Math.max(lastId.current, numericMax(next)); return next; });
  }, []);

  // initial history
  useEffect(() => {
    let live = true;
    api.get(`/claims/${claimId}/messages`)
      .then((r) => { if (!live) return; setStatus(r.data.conversation_status); setHasMore(r.data.has_more_before); setMessages(r.data.messages); lastId.current = numericMax(r.data.messages); })
      .catch((e) => live && setNotice(errorMessage(e)));
    return () => { live = false; };
  }, [claimId]);

  // join the room on every (re)connect, then recover anything missed while offline
  useEffect(() => {
    if (!socket || !connected) return undefined;
    let live = true;
    socket.emit('claim:join', { claim_id: claimId }, (ack) => {
      if (!live || !ack?.ok) return;
      setStatus(ack.conversation_status);
      api.get(`/claims/${claimId}/messages`, { params: { after_id: lastId.current } })
        .then((r) => live && r.data.messages.length && merge(r.data.messages)).catch(() => {});
    });
    return () => { live = false; socket.emit('claim:leave', { claim_id: claimId }); };
  }, [socket, connected, claimId, merge]);

  // live events
  useEffect(() => {
    if (!socket) return undefined;
    const mine = (p) => p.claim_id === claimId;
    const onNew = (p) => { if (mine(p)) { merge([p.message]); if (p.message.sender_role === role) return; setTyping(false); } };
    const onRead = (p) => {
      if (!mine(p) || p.reader_role === role) return;
      setMessages((cur) => cur.map((m) => (m.sender_role === role && typeof m.id === 'number' && m.id <= p.up_to_id && !m.read_at ? { ...m, read_at: new Date().toISOString() } : m)));
    };
    const onTyping = (p) => {
      if (!mine(p) || p.role === role) return;
      setTyping(true); clearTimeout(typingTimer.current); typingTimer.current = setTimeout(() => setTyping(false), 3000);
    };
    const onClaim = (p) => { if (mine(p) && ['rejected', 'cancelled', 'expired'].includes(p.status)) setStatus('closed'); };
    socket.on('message:new', onNew); socket.on('message:read', onRead); socket.on('typing', onTyping); socket.on('claim:updated', onClaim);
    return () => { socket.off('message:new', onNew); socket.off('message:read', onRead); socket.off('typing', onTyping); socket.off('claim:updated', onClaim); clearTimeout(typingTimer.current); };
  }, [socket, claimId, role, merge]);

  // read receipts: whenever the newest message from the other side is unread and this tab is visible
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
    const incoming = messages.filter((m) => m.type === 'text' && m.sender_role !== role && typeof m.id === 'number');
    const newest = incoming.length ? incoming[incoming.length - 1].id : 0;
    if (!newest || newest <= lastRead.current || document.visibilityState !== 'visible') return;
    lastRead.current = newest;
    if (socket?.connected) socket.emit('message:read', { claim_id: claimId, up_to_id: newest });
    else api.post(`/claims/${claimId}/messages/read`, { up_to_id: newest }).catch(() => {});
  }, [messages, role, socket, claimId]);

  const loadOlder = async () => {
    const first = messages.find((m) => typeof m.id === 'number');
    if (!first) return;
    try {
      const r = await api.get(`/claims/${claimId}/messages`, { params: { before_id: first.id } });
      setHasMore(r.data.has_more_before); merge(r.data.messages);
    } catch (e) { setNotice(errorMessage(e)); }
  };

  const onType = (e) => {
    setText(e.target.value); setNotice('');
    const now = Date.now();
    if (socket?.connected && now - lastTypingSent.current > 2000) { lastTypingSent.current = now; socket.emit('typing', { claim_id: claimId }); }
  };

  const send = async (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || body.length > MAX) return;
    const tmpId = `tmp-${Date.now()}`;
    setMessages((cur) => [...cur, { id: tmpId, pending: true, type: 'text', sender_role: role, sender_alias: 'You', body, created_at: new Date().toISOString(), read_at: null }]);
    setText('');
    const drop = (patch) => setMessages((cur) => cur.map((m) => (m.id === tmpId ? { ...m, ...patch } : m)));
    try {
      let res;
      if (socket?.connected) {
        res = await new Promise((resolve) => socket.timeout(8000).emit('message:send', { claim_id: claimId, body, client_id: tmpId }, (err, ack) => resolve(err ? { ok: false, error: { message: 'The server did not answer in time.' } } : ack)));
      } else {
        const r = await api.post(`/claims/${claimId}/messages`, { body });
        res = { ok: true, ...r.data };
      }
      if (!res.ok) throw new Error(res.error?.message || 'Could not send.');
      setMessages((cur) => { const next = upsert(cur.filter((m) => m.id !== tmpId), res.message); lastId.current = Math.max(lastId.current, numericMax(next)); return next; });
      if (res.masked) setNotice('For everyone’s safety, phone numbers, emails and links are hidden in chat. Keep the conversation in the app.');
    } catch (err) {
      drop({ pending: false, failed: true });
      setNotice(err.response ? errorMessage(err) : err.message);
    }
  };

  const lastOwn = [...messages].reverse().find((m) => m.sender_role === role && typeof m.id === 'number');
  const closed = status === 'closed';
  const warn = looksLikeContactInfo(text);

  return (
    <section className="chat" aria-label="Conversation">
      <div className="chat-head">
        <h2>Conversation</h2>
        <span className={`dot ${connected ? 'on' : 'off'}`} title={connected ? 'Live' : 'Offline: messages still send, updates may be delayed'}>{connected ? 'Live' : 'Reconnecting…'}</span>
      </div>
      <p className="hint">Only the two of you can see this chat. You appear by alias only. Do not share phone numbers, emails or links.</p>
      <div className="chat-log" role="log" aria-live="polite">
        {hasMore && <button className="linklike" onClick={loadOlder}>Load earlier messages</button>}
        {messages.map((m) => (
          m.type === 'system'
            ? <p key={m.id} className="sys">{m.body}</p>
            : (
              <div key={m.id} className={`bubble ${m.sender_role === role ? 'mine' : 'theirs'}${m.failed ? ' failed' : ''}`}>
                <span className="who">{m.sender_role === role ? 'You' : m.sender_alias}</span>
                <p>{m.body}</p>
                <span className="when">
                  {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  {m.pending && ' · sending…'}{m.failed && ' · not sent'}
                  {lastOwn && m.id === lastOwn.id && m.read_at && ' · Seen'}
                </span>
              </div>
            )
        ))}
        {typing && <p className="typing">typing…</p>}
        <div ref={endRef} />
      </div>
      {closed
        ? <p className="muted">This chat is closed.</p>
        : (
          <form onSubmit={send} className="chat-form">
            {warn && <p className="warn" role="status">This looks like contact details. They will be hidden before sending.</p>}
            <div className="row">
              <textarea rows={2} value={text} maxLength={MAX} onChange={onType} aria-label="Message" placeholder="Write a message…" />
              <button className="btn" disabled={!text.trim()}>Send</button>
            </div>
            <span className="muted small-text">{text.length}/{MAX}</span>
          </form>
        )}
      {notice && <p className="notice" role="status">{notice}</p>}
    </section>
  );
}
