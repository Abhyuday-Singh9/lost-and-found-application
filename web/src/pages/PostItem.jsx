import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useCategories } from '../components/FilterBar.jsx';
import LocationPicker from '../components/LocationPicker.jsx';
import { templatesFor } from '../questionTemplates.js';

const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const blankQ = () => ({ question: '', answer_type: 'free_text', expected_answer: '', choices: '' });

function toPayload(type, f) {
  const p = {
    type,
    title: f.title,
    public_description: f.public_description,
    category_id: Number(f.category_id),
    event_at: new Date(f.event_at).toISOString(),
    location: f.location,
  };
  for (const k of ['private_notes', 'color', 'brand', 'address_hint']) if (f[k]?.trim()) p[k] = f[k].trim();
  if (f.doc_subtype) p.doc_subtype = f.doc_subtype;
  if (type === 'found') {
    p.holding_type = f.holding_type;
    p.questions = f.questions.map((q) => ({
      question: q.question,
      answer_type: q.answer_type,
      ...(q.expected_answer ? { expected_answer: q.expected_answer } : {}),
      ...(q.answer_type === 'choice' ? { choices: q.choices.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
    }));
  }
  return p;
}

export default function PostItem({ type }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const cats = useCategories();
  const isFound = type === 'found';
  const steps = isFound ? ['Details', 'Where & when', 'Questions', 'Photos'] : ['Details', 'Where & when', 'Photos'];
  const [step, setStep] = useState(0);
  const [f, setF] = useState({
    title: '', public_description: '', private_notes: '', category_id: '', color: '', brand: '',
    doc_subtype: '', event_at: localNow(), address_hint: '', location: null, holding_type: 'with_finder',
    questions: [blankQ(), blankQ(), blankQ()],
  });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const category = cats.find((c) => String(c.id) === String(f.category_id));
  const sensitive = category?.is_sensitive;
  const applySuggestions = () =>
    setF((s) => ({ ...s, questions: templatesFor(category?.name).map((t) => ({ ...blankQ(), question: t.question, answer_type: t.answer_type })) }));
  const name = steps[step];

  if (user && !user.email_verified) {
    return <div className="panel narrow"><h1>Verify your email first</h1><p>We need a verified email before you can post. Check your inbox for the link.</p></div>;
  }

  const setQ = (i, patch) => setF((s) => ({ ...s, questions: s.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));
  const canNext = () => {
    if (name === 'Details') return f.title.length >= 3 && f.public_description.length >= 10 && f.category_id;
    if (name === 'Where & when') return f.location && f.event_at;
    if (name === 'Questions') return f.questions.length >= 3 && f.questions.every((q) => q.question.length >= 5 && (q.answer_type === 'free_text' || q.expected_answer) && (q.answer_type !== 'choice' || q.choices.split(',').filter((s) => s.trim()).length >= 3));
    return true;
  };

  const submit = async () => {
    setBusy(true); setError('');
    let created;
    try {
      created = (await api.post('/items', toPayload(type, f))).data.item;
    } catch (e) { setBusy(false); return setError(errorMessage(e)); }
    const failed = [];
    for (const file of files) {
      const fd = new FormData();
      fd.append('image', file);
      fd.append('is_public', 'true');
      try { await api.post(`/items/${created.id}/images`, fd); } catch (e) { failed.push(`${file.name}: ${errorMessage(e)}`); }
    }
    setBusy(false);
    if (failed.length) alert(`Your report was created, but some photos failed:\n${failed.join('\n')}`);
    nav(`/items/${created.id}`);
  };

  return (
    <div className="panel">
      <h1>{isFound ? 'I found something' : 'I lost something'}</h1>
      <ol className="steps">{steps.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{s}</li>)}</ol>

      {name === 'Details' && (
        <>
          <label>Category
            <select value={f.category_id} onChange={(e) => setF((s) => ({ ...s, category_id: e.target.value, doc_subtype: '' }))} required>
              <option value="">Choose…</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          {sensitive && <p className="hint">This is a sensitive category. Your title and description are kept private and shown publicly as “Identity document”. Never post ID numbers in public text.</p>}
          {sensitive && (
            <label>Document type (private, used only to improve matching)
              <select value={f.doc_subtype} onChange={set('doc_subtype')}>
                <option value="">Not sure / other</option>
                <option value="passport">Passport</option>
                <option value="national_id">National identity card</option>
                <option value="driving_licence">Driving licence</option>
                <option value="student_id">Student ID card</option>
                <option value="bank_card">Bank card</option>
              </select>
            </label>
          )}
          <label>Title<input value={f.title} onChange={set('title')} maxLength={120} placeholder="e.g. Black wallet" /></label>
          <label>Public description (visible to everyone — leave out unique details a thief could repeat)
            <textarea value={f.public_description} onChange={set('public_description')} rows={4} maxLength={2000} />
          </label>
          <div className="row wrap">
            <label>Colour<input value={f.color} onChange={set('color')} maxLength={30} /></label>
            <label>Brand<input value={f.brand} onChange={set('brand')} maxLength={60} /></label>
          </div>
          <label>Private notes (only you can see these)<textarea value={f.private_notes} onChange={set('private_notes')} rows={2} maxLength={1000} /></label>
        </>
      )}

      {name === 'Where & when' && (
        <>
          <label>{isFound ? 'When did you find it?' : 'When did you lose it?'}<input type="datetime-local" value={f.event_at} max={localNow()} onChange={set('event_at')} /></label>
          <LocationPicker value={f.location} onChange={(location) => setF((s) => ({ ...s, location }))} />
          <label>Area description (public, e.g. “near Paona Bazar”)<input value={f.address_hint} onChange={set('address_hint')} maxLength={255} /></label>
          {isFound && (
            <label>Where is the item now?
              <select value={f.holding_type} onChange={set('holding_type')}>
                <option value="with_finder">With me</option><option value="at_police">At a police station</option><option value="at_custody_point">At a custody point</option>
              </select>
            </label>
          )}
        </>
      )}

      {name === 'Questions' && (
        <>
          <p className="hint">Ask 3–5 things only the real owner would know. The answers are encrypted and never shown publicly. Don’t reveal the answer in your public description, and avoid yes/no questions: anyone can guess those.</p>
          <button type="button" className="ghost" onClick={applySuggestions}>Suggest questions for {category?.name || 'this item'}</button>
          {f.questions.map((q, i) => (
            <fieldset key={i} className="q">
              <legend>Question {i + 1}</legend>
              <input placeholder="e.g. What is the lock-screen wallpaper?" value={q.question} onChange={(e) => setQ(i, { question: e.target.value })} maxLength={300} />
              <div className="row wrap">
                <select value={q.answer_type} onChange={(e) => setQ(i, { answer_type: e.target.value })}>
                  <option value="free_text">Free text (I review it)</option><option value="exact">Exact answer</option><option value="choice">Multiple choice</option>
                </select>
                {q.answer_type !== 'free_text' && <input placeholder="Correct answer" value={q.expected_answer} onChange={(e) => setQ(i, { expected_answer: e.target.value })} maxLength={200} />}
                {q.answer_type === 'free_text' && <input placeholder="Expected answer (optional, for your reference)" value={q.expected_answer} onChange={(e) => setQ(i, { expected_answer: e.target.value })} maxLength={200} />}
              </div>
              {q.answer_type === 'choice' && <input placeholder="3-6 choices, comma-separated (the correct one plus believable decoys)" value={q.choices} onChange={(e) => setQ(i, { choices: e.target.value })} />}
              {f.questions.length > 3 && <button type="button" className="linklike" onClick={() => setF((s) => ({ ...s, questions: s.questions.filter((_, j) => j !== i) }))}>Remove</button>}
            </fieldset>
          ))}
          {f.questions.length < 5 && <button type="button" className="ghost" onClick={() => setF((s) => ({ ...s, questions: [...s.questions, blankQ()] }))}>Add question</button>}
        </>
      )}

      {name === 'Photos' && (
        <>
          <p className="hint">Up to 5 photos, JPEG/PNG/WebP, 5 MB each. Location data is stripped from every photo.{sensitive && ' Photos of sensitive items are never shown publicly.'}</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => setFiles(Array.from(e.target.files).slice(0, 5))} />
          <ul>{files.map((x) => <li key={x.name}>{x.name} ({Math.round(x.size / 1024)} KB)</li>)}</ul>
          <h3>Review</h3>
          <p><strong>{sensitive ? 'Identity document' : f.title}</strong> — {f.location ? `${f.location.lat}, ${f.location.lng} (shown publicly as a ~300 m area)` : 'no location'}</p>
        </>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="row between">
        <button className="ghost" disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>Back</button>
        {step < steps.length - 1
          ? <button className="btn" disabled={!canNext()} onClick={() => setStep(step + 1)}>Next</button>
          : <button className={`btn ${type}`} disabled={busy} onClick={submit}>{busy ? 'Posting…' : 'Post report'}</button>}
      </div>
    </div>
  );
}
