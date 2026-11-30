import { useCallback, useEffect, useState } from 'react';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import { api, errorMessage } from '../api/client.js';
import { methodLabel } from '../claimLabels.js';
import { useRealtime } from '../realtime/RealtimeContext.jsx';
import HandoverCode from './HandoverCode.jsx';
import CodeEntry from './CodeEntry.jsx';
import HandoverForm from './HandoverForm.jsx';

// The agreed meeting point. Only the two parties ever receive these coordinates (the API answers everyone else with 404).
function MeetingMap({ lat, lng }) {
  return (
    <MapContainer center={[lat, lng]} zoom={16} style={{ height: 220 }} scrollWheelZoom={false}>
      <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Marker position={[lat, lng]} />
    </MapContainer>
  );
}

function Arrangement({ h }) {
  return (
    <div className="panel">
      <h3>Meeting arrangement</h3>
      <dl className="facts">
        <dt>How</dt><dd>{methodLabel(h.method)}</dd>
        <dt>When</dt><dd>{h.meet_at ? new Date(h.meet_at).toLocaleString() : '—'}</dd>
        <dt>Where</dt><dd>{h.meet_location_text}</dd>
      </dl>
      {h.meet_lat != null && <MeetingMap lat={h.meet_lat} lng={h.meet_lng} />}
      <p className="notice small-text">Meet in a public place and do not share personal contact details. If anything feels wrong, stay away and report it.</p>
    </div>
  );
}

function Stars({ value, onChange }) {
  return (
    <fieldset className="stars">
      <legend>Rate the finder (optional)</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className="star">
          <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} />
          <span aria-hidden="true">{n <= value ? '★' : '☆'}</span>
          <span className="sr-only">{n} out of 5</span>
        </label>
      ))}
    </fieldset>
  );
}

function Confirmation({ role, h, busy, call }) {
  const [rating, setRating] = useState(0);
  const mine = role === 'claimant' ? h.claimant_confirmed : h.finder_confirmed;
  const theirs = role === 'claimant' ? h.finder_confirmed : h.claimant_confirmed;
  return (
    <div className="panel">
      <h3>Handover complete</h3>
      <p>{role === 'claimant' ? 'The finder entered your code. Please confirm that you have your item.' : 'The code was accepted. Please confirm the handover.'}</p>
      {!mine && (
        <>
          {role === 'claimant' && <Stars value={rating} onChange={setRating} />}
          <button className="btn found" disabled={busy} onClick={() => call('/confirm', role === 'claimant' && rating ? { rating } : {})}>
            {role === 'claimant' ? 'I received my item' : 'I handed the item over'}
          </button>
        </>
      )}
      {mine && role === 'claimant' && !h.rated && (
        <>
          <Stars value={rating} onChange={setRating} />
          <button className="ghost" disabled={busy || !rating} onClick={() => call('/confirm', { rating })}>Send rating</button>
        </>
      )}
      {mine && <p className="muted">You confirmed.{h.claimant_confirmed && h.finder_confirmed ? ' Everyone has confirmed; this item is closed.' : ` Waiting for the ${role === 'claimant' ? 'finder' : 'claimant'}.`}</p>}
      {!mine && theirs && <p className="muted small-text">The {role === 'claimant' ? 'finder' : 'claimant'} already confirmed.</p>}
    </div>
  );
}

/** Stage 3 of a claim (guide 7.4). Rendered for an approved / handover / completed claim, for both parties. */
export default function HandoverPanel({ claim, onChanged }) {
  const role = claim.role;
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reschedule, setReschedule] = useState(false);
  const { socket } = useRealtime();

  const load = useCallback(
    () => api.get(`/claims/${claim.id}/handover`).then((r) => setState(r.data)).catch((e) => setError(errorMessage(e))),
    [claim.id],
  );
  useEffect(() => { load(); }, [load, claim.status]);
  useEffect(() => {
    if (!socket) return undefined;
    const onUpdate = (p) => { if (p.claim_id === claim.id) load(); };
    socket.on('claim:updated', onUpdate);
    return () => socket.off('claim:updated', onUpdate);
  }, [socket, claim.id, load]);

  const call = async (path, body) => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post(`/claims/${claim.id}/handover${path}`, body);
      setState(r.data);
      setReschedule(false);
      if (onChanged) onChanged();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!state) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading the handover…</p>;
  const h = state.handover;

  let body = null;
  if (!h) {
    body = state.can_schedule ? (
      <div className="panel">
        <h3>Arrange the handover</h3>
        <p>You approved this claim. Choose where and when to hand the item over. The claimant then gets a one-time code to show you in person.</p>
        <HandoverForm onSubmit={(payload) => call('', payload)} busy={busy} submitLabel="Arrange handover" />
      </div>
    ) : (
      <div className="panel">
        <h3>Handover</h3>
        <p>{role === 'claimant' ? 'The finder is choosing where and when to meet. You will be notified, and your one-time code will appear here.' : 'Waiting.'}</p>
      </div>
    );
  } else if (h.status === 'inactive') {
    body = <div className="panel"><h3>Handover</h3><p className="muted">This handover is no longer active.</p></div>;
  } else {
    body = (
      <>
        <Arrangement h={h} />
        {h.status === 'scheduled' && role === 'claimant' && <div className="panel"><HandoverCode claimId={claim.id} version={h.issued_at} /></div>}
        {h.status === 'scheduled' && role === 'finder' && (
          <div className="panel">
            <h3>At the meeting</h3>
            <CodeEntry claimId={claim.id} attemptsLeft={h.attempts_left} onDone={(data) => { setState(data); if (onChanged) onChanged(); }} onReload={load} />
          </div>
        )}
        {['locked', 'expired'].includes(h.status) && (
          <div className="panel">
            <h3>{h.status === 'locked' ? 'Code locked' : 'Code expired'}</h3>
            <p>{h.status === 'locked'
              ? 'Too many wrong codes were entered, so this code can no longer be used.'
              : 'The code was not used in time.'}
              {role === 'finder' ? ' Issue a new code to continue.' : ' Ask the finder to issue a new code; you will be notified.'}</p>
          </div>
        )}
        {role === 'finder' && ['scheduled', 'locked', 'expired'].includes(h.status) && (
          h.reissues_left > 0 ? (
            <div className="panel">
              {!reschedule ? (
                <div className="row wrap">
                  <button className="ghost" disabled={busy} onClick={() => (['locked', 'expired'].includes(h.status) ? setReschedule(true) : setReschedule((v) => !v))}>
                    {['locked', 'expired'].includes(h.status) ? 'Issue a new code' : 'Reschedule / issue a new code'}
                  </button>
                  <span className="muted small-text">{h.reissues_left} left</span>
                </div>
              ) : (
                <>
                  <h3>New code{h.status === 'scheduled' ? ' and new arrangement' : ''}</h3>
                  <p className="muted small-text">The old code stops working immediately.</p>
                  <HandoverForm
                    initial={{ method: h.method, meet_location_text: h.meet_location_text, meet_lat: h.meet_lat, meet_lng: h.meet_lng }}
                    onSubmit={(payload) => call('/reissue', payload)}
                    busy={busy}
                    submitLabel="Issue new code"
                  />
                  <button className="ghost" onClick={() => setReschedule(false)}>Cancel</button>
                </>
              )}
            </div>
          ) : <p className="muted small-text">The code cannot be re-issued again. Please contact a moderator if you need help.</p>
        )}
        {h.status === 'completed' && <Confirmation role={role} h={h} busy={busy} call={call} />}
      </>
    );
  }

  return (
    <section className="handover" aria-label="Handover">
      <h2>Handover</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {body}
    </section>
  );
}
