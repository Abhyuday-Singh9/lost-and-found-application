import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { CLAIMANT_STATUS, FINDER_STATUS, REJECT_REASONS, reasonLabel } from '../claimLabels.js';
import ChatPanel from '../components/ChatPanel.jsx';
import HandoverPanel from '../components/HandoverPanel.jsx';
import StatusTimeline from '../components/StatusTimeline.jsx';
import { useRealtime } from '../realtime/RealtimeContext.jsx';

const HANDOVER_STAGES = ['approved', 'handover_pending', 'completed'];
const FOLLOWING = ['under_review', 'chat_open', 'approved', 'handover_pending', 'completed'];

function ClaimantView({ claim, act, busy, reload }) {
  const open = ['under_review', 'chat_open', 'approved', 'handover_pending'].includes(claim.status);
  return (
    <>
      <div className="meta">
        <span className={`tag claim-${claim.status}`}>{CLAIMANT_STATUS[claim.status] || claim.status}</span>
        <span className="muted">Attempt {claim.attempt_no} of {claim.max_attempts}</span>
      </div>
      <h1>{claim.item.title}</h1>
      <p className="muted">Finder: <strong>{claim.finder_alias}</strong></p>

      {claim.status === 'under_review' && <p>The finder is reviewing your answers. You will be told when something changes.</p>}
      {claim.status === 'chat_open' && <p>The finder wants to ask a few follow-up questions. Answer them in the conversation below.</p>}
      {claim.status === 'auto_failed' && <p>Your answers did not match closely enough. We do not say which were wrong.</p>}
      {['rejected', 'cancelled', 'expired'].includes(claim.status) && claim.decision_reason && (
        <p className="muted">Reason: {reasonLabel(claim.decision_reason)}</p>
      )}

      {HANDOVER_STAGES.includes(claim.status) && <HandoverPanel claim={claim} onChanged={reload} />}
      {FOLLOWING.includes(claim.status) && <StatusTimeline itemId={claim.item.id} title="Where things stand" refreshKey={`${claim.status}|${claim.updated_at}`} />}

      {claim.conversation_id && <ChatPanel claimId={claim.id} role="claimant" />}

      <p className="row">
        {open && <button className="ghost" disabled={busy} onClick={() => confirm('Withdraw this claim?') && act('cancel')}>Withdraw claim</button>}
        {/* once the finder verified you the item leaves the public board, so its page would answer 404 */}
        {['active', 'claim_pending'].includes(claim.item.status) && <Link to={`/items/${claim.item.id}`} className="btn ghost">View item</Link>}
      </p>
    </>
  );
}

function FinderView({ claim, setClaim, act, busy, setError, reload }) {
  const [marks, setMarks] = useState(() => Object.fromEntries(claim.answers.map((a) => [a.question_id, a.finder_mark || ''])));
  const markSig = claim.answers.map((a) => a.finder_mark || '').join(',');
  useEffect(() => { setMarks(Object.fromEntries(claim.answers.map((a) => [a.question_id, a.finder_mark || '']))); }, [claim.id, markSig]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reason, setReason] = useState('answers_incorrect');
  const canAct = claim.role === 'finder';
  const reviewable = ['under_review', 'chat_open'].includes(claim.status);

  const saveMarks = async () => {
    const list = Object.entries(marks).filter(([, m]) => m).map(([question_id, mark]) => ({ question_id, mark }));
    if (!list.length) return;
    try { const r = await api.post(`/claims/${claim.id}/review`, { marks: list }); setClaim(r.data.claim); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <>
      <div className="meta">
        <span className={`tag claim-${claim.status}`}>{FINDER_STATUS[claim.status] || claim.status}</span>
        {claim.auto_score !== null && <span className="muted">Auto-check: {claim.auto_score}% of the objective questions</span>}
      </div>
      <h1>Claim by {claim.claimant_alias}</h1>
      <p className="muted">For: <Link to={`/items/${claim.item.id}`}>{claim.item.title}</Link> · they appear by alias only</p>

      <h2>Their answers</h2>
      <ol className="answers">
        {claim.answers.map((a) => (
          <li key={a.question_id} className="panel">
            <strong>{a.question}</strong>
            <p className="answer-text">“{a.answer}”</p>
            <div className="muted small-text">
              Your answer: <code>{a.expected_answer ?? '(no fixed answer: judge it yourself)'}</code>
              {a.auto_match !== null && <span className={`tag ${a.auto_match ? 'found' : 'lost'}`}>{a.auto_match ? 'Matches' : 'Does not match'}</span>}
            </div>
            {canAct && reviewable && (
              <label className="inline">Your verdict{' '}
                <select value={marks[a.question_id]} onChange={(e) => setMarks((m) => ({ ...m, [a.question_id]: e.target.value }))}>
                  <option value="">—</option><option value="correct">Correct</option><option value="wrong">Wrong</option><option value="unsure">Not sure</option>
                </select>
              </label>
            )}
          </li>
        ))}
      </ol>
      {canAct && reviewable && <button className="ghost" disabled={busy} onClick={saveMarks}>Save my verdicts</button>}

      {canAct && claim.status === 'under_review' && (
        <div className="panel">
          <h2>Next step</h2>
          <p>Before handing anything over, ask the claimant a few follow-up questions in the app. This step is required.</p>
          <button className="btn found" disabled={busy} onClick={() => act('open-chat')}>Ask follow-up questions</button>
        </div>
      )}
      {canAct && HANDOVER_STAGES.includes(claim.status) && <HandoverPanel claim={claim} onChanged={reload} />}
      {canAct && FOLLOWING.includes(claim.status) && <StatusTimeline itemId={claim.item.id} refreshKey={`${claim.status}|${claim.updated_at}`} />}
      {claim.conversation_id && <ChatPanel claimId={claim.id} role="finder" />}

      {canAct && claim.status === 'chat_open' && (
        <div className="panel">
          <h2>Decide</h2>
          <p>When you are satisfied the claimant owns the item, approve the claim.</p>
          <button className="btn found" disabled={busy} onClick={() => confirm('Approve this claim? Other open claims will be declined.') && act('approve')}>Approve claim</button>
        </div>
      )}
      {canAct && reviewable && (
        <div className="panel">
          <h2>Reject</h2>
          <div className="row wrap">
            <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
              {REJECT_REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button className="ghost" disabled={busy} onClick={() => confirm('Reject this claim? The claimant will not be able to try again.') && act('reject', { reason })}>Reject claim</button>
          </div>
        </div>
      )}
      {claim.decision_reason && <p className="muted">Decision: {reasonLabel(claim.decision_reason)}</p>}
    </>
  );
}

export default function ClaimDetail() {
  const { id } = useParams();
  const [claim, setClaim] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get(`/claims/${id}`).then((r) => setClaim(r.data.claim)).catch((e) => setError(errorMessage(e))), [id]);
  useEffect(() => { load(); }, [load]);
  const { socket } = useRealtime();
  useEffect(() => {
    if (!socket) return undefined;
    const onUpdate = (p) => { if (p.claim_id === id) load(); };
    socket.on('claim:updated', onUpdate);
    return () => socket.off('claim:updated', onUpdate);
  }, [socket, id, load]);

  const act = async (action, body) => {
    setBusy(true); setError('');
    try { const r = await api.post(`/claims/${id}/${action}`, body); setClaim(r.data.claim); }
    catch (e) { setError(errorMessage(e)); await load(); } finally { setBusy(false); }
  };

  if (!claim) return error ? <p className="error" role="alert">{error} <Link to="/claims">My claims</Link></p> : <p className="muted">Loading…</p>;
  return (
    <article className="detail">
      {error && <p className="error" role="alert">{error}</p>}
      {claim.role === 'claimant'
        ? <ClaimantView claim={claim} act={act} busy={busy} reload={load} />
        : <FinderView claim={claim} setClaim={setClaim} act={act} busy={busy} setError={setError} reload={load} />}
    </article>
  );
}
