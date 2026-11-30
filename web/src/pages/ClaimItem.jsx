import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import CaptchaField from '../components/CaptchaField.jsx';

export default function ClaimItem() {
  const { id } = useParams();
  const [form, setForm] = useState(null);
  const [answers, setAnswers] = useState({});
  const [lostReports, setLostReports] = useState([]);
  const [params] = useSearchParams();
  const [lostId, setLostId] = useState(params.get('lost') || ''); // pre-selected when coming from a match
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get(`/items/${id}/claim-form`).then((r) => setForm(r.data)).catch((e) => setError(errorMessage(e)));
    api.get('/items/mine')
      .then((r) => {
        const open = r.data.items.filter((i) => i.type === 'lost' && i.status === 'active');
        setLostReports(open);
        setLostId((cur) => (open.some((i) => i.id === cur) ? cur : '')); // ignore a stale or foreign ?lost= value
      })
      .catch(() => {});
  }, [id]);

  if (error && !form) return <p className="error" role="alert">{error} <Link to={`/items/${id}`}>Back to the item</Link></p>;
  if (!form) return <p className="muted">Loading…</p>;

  if (result) {
    const failed = result.status === 'auto_failed';
    return (
      <div className="panel narrow-wide">
        <h1>{failed ? 'We could not verify your answers' : 'Claim sent to the finder'}</h1>
        {failed ? (
          <>
            <p>The answers did not match closely enough. For safety we do not say which ones were wrong.</p>
            <p className="muted">You can try again after {form.attempts.cooldown_hours} hours. Attempts used: {result.attempt_no} of {result.max_attempts}.</p>
          </>
        ) : (
          <p>The finder will review your answers and may ask follow-up questions. You can follow progress under <Link to={`/claims/${result.id}`}>this claim</Link>.</p>
        )}
        <p><Link to="/claims" className="btn">My claims</Link> <Link to={`/items/${id}`} className="btn ghost">Back to the item</Link></p>
      </div>
    );
  }

  const set = (qid, v) => setAnswers((a) => ({ ...a, [qid]: v }));
  const complete = form.questions.every((q) => (answers[q.id] || '').trim());

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { answers: form.questions.map((q) => ({ question_id: q.id, answer: answers[q.id].trim() })) };
      if (lostId) body.lost_item_id = lostId;
      if (captchaToken) body.captcha_token = captchaToken;
      const r = await api.post(`/items/${id}/claims`, body);
      setResult(r.data.claim);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const blocked = !form.attempts.can_submit;

  return (
    <div className="claim-form">
      <p className="muted"><Link to={`/items/${id}`}>← {form.item.title}</Link></p>
      <h1>Prove this is yours</h1>
      <p>The finder (<strong>{form.item.poster_alias}</strong>) set these questions. Answer from memory — nothing here is shown to anyone but the finder.</p>
      <p className="hint">Attempt {Math.min(form.attempts.used + 1, form.attempts.max)} of {form.attempts.max}. Wrong guesses use up attempts, so only answer what you actually know.</p>

      {blocked && (
        <p className="error" role="alert">
          {form.attempts.blocked_message}
          {form.attempts.retry_at && <> You can try again {new Date(form.attempts.retry_at).toLocaleString()}.</>}
        </p>
      )}

      <form onSubmit={submit}>
        {form.questions.map((q, i) => (
          <fieldset key={q.id} className="qa" disabled={blocked}>
            <legend>{i + 1}. {q.question}</legend>
            {q.answer_type === 'choice' && q.choices.map((c) => (
              <label key={c} className="inline radio">
                <input type="radio" name={q.id} value={c} checked={answers[q.id] === c} onChange={() => set(q.id, c)} /> {c}
              </label>
            ))}
            {q.answer_type === 'exact' && (
              <input value={answers[q.id] || ''} maxLength={500} onChange={(e) => set(q.id, e.target.value)} autoComplete="off" />
            )}
            {q.answer_type === 'free_text' && (
              <textarea rows={3} value={answers[q.id] || ''} maxLength={500} onChange={(e) => set(q.id, e.target.value)} />
            )}
          </fieldset>
        ))}

        {lostReports.length > 0 && (
          <label>
            Did you report this as lost? (optional)
            <select value={lostId} onChange={(e) => setLostId(e.target.value)} disabled={blocked}>
              <option value="">— No / not sure —</option>
              {lostReports.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
            </select>
          </label>
        )}

        {error && <p className="error" role="alert">{error}</p>}
        <CaptchaField onChange={setCaptchaToken} />
        <button className="btn found" disabled={busy || blocked || !complete}>{busy ? 'Sending…' : 'Send my answers'}</button>
      </form>
    </div>
  );
}
