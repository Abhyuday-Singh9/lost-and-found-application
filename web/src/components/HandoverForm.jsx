import { useState } from 'react';
import { HANDOVER_METHODS } from '../claimLabels.js';
import LocationPicker from './LocationPicker.jsx';
import { looksLikeContactInfo } from '../contactCheck.js';

const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const defaultTime = () => { const d = new Date(Date.now() + 60 * 60 * 1000); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); return d; };

/**
 * Where and when to hand the item over (used to arrange the handover and to re-issue the code / reschedule).
 * The server only accepts a time inside the code's validity window (`windowHours`).
 */
export default function HandoverForm({ onSubmit, busy, submitLabel, windowHours = 24, initial = null }) {
  const [method, setMethod] = useState(initial?.method || 'police_station');
  const [when, setWhen] = useState(toLocalInput(defaultTime()));
  const [place, setPlace] = useState(initial?.meet_location_text || '');
  const [pinOn, setPinOn] = useState(initial?.meet_lat != null);
  const [pin, setPin] = useState(initial?.meet_lat != null ? { lat: initial.meet_lat, lng: initial.meet_lng } : null);
  const [localError, setLocalError] = useState('');

  const min = toLocalInput(new Date(Date.now() - 5 * 60 * 1000));
  const max = toLocalInput(new Date(Date.now() + windowHours * 3600 * 1000));

  const submit = (e) => {
    e.preventDefault();
    setLocalError('');
    if (place.trim().length < 3) return setLocalError('Describe the meeting place, for example the name of the police station.');
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return setLocalError('Choose a meeting time.');
    return onSubmit({
      method,
      meet_at: at.toISOString(),
      meet_location_text: place.trim(),
      ...(pinOn && pin ? { meet_lat: pin.lat, meet_lng: pin.lng } : {}),
    });
  };

  return (
    <form onSubmit={submit} className="handover-form">
      <label>How will you hand it over?
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          {HANDOVER_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label>When
        <input type="datetime-local" value={when} min={min} max={max} onChange={(e) => setWhen(e.target.value)} required />
        <span className="muted small-text">Within the next {windowHours} hours (the code is valid for {windowHours} h). You can issue a new code later to reschedule.</span>
      </label>
      <label>Where
        <input value={place} maxLength={255} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Imphal Police Station, main gate" required />
      </label>
      {looksLikeContactInfo(place) && <p className="warn" role="status">Phone numbers, emails and links are removed automatically. Arrange details in the chat instead.</p>}
      <label className="inline"><input type="checkbox" checked={pinOn} onChange={(e) => setPinOn(e.target.checked)} /> Pin the meeting point on a map</label>
      {pinOn && <LocationPicker value={pin} onChange={setPin} height={240} />}
      <p className="notice small-text">Choose a busy, public place, ideally a police station. Do not go alone to a quiet spot, and never share your phone number or address here.</p>
      {localError && <p className="error" role="alert">{localError}</p>}
      <button className="btn found" disabled={busy}>{submitLabel}</button>
    </form>
  );
}
