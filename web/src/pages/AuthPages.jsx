import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import CaptchaField from '../components/CaptchaField.jsx';

function useForm(initial) {
  const [v, setV] = useState(initial);
  return [v, (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))];
}

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, bind] = useForm({ email: '', password: '' });
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setError('');
    try { await login(f.email, f.password); nav(loc.state?.from || '/', { replace: true }); }
    catch (err) { setError(errorMessage(err)); }
  };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Sign in</h1>
      <label>Email<input type="email" required autoComplete="email" value={f.email} onChange={bind('email')} /></label>
      <label>Password<input type="password" required autoComplete="current-password" value={f.password} onChange={bind('password')} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" type="submit">Sign in</button>
      <p className="small-text"><Link to="/forgot-password">Forgot password?</Link> · <Link to="/register">Create account</Link></p>
    </form>
  );
}

export function Register() {
  const [f, bind] = useForm({ email: '', password: '', full_name: '' });
  const [error, setError] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [done, setDone] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setError('');
    try { await api.post('/auth/register', { email: f.email, password: f.password, ...(f.full_name ? { full_name: f.full_name } : {}), ...(captchaToken ? { captcha_token: captchaToken } : {}) }); setDone(true); }
    catch (err) { setError(errorMessage(err)); }
  };
  if (done) return <div className="panel narrow"><h1>Check your email</h1><p>We sent a verification link to <strong>{f.email}</strong>. Then <Link to="/login">sign in</Link>.</p></div>;
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Create account</h1>
      <label>Email<input type="email" required autoComplete="email" value={f.email} onChange={bind('email')} /></label>
      <label>Name (optional, never shown to others)<input autoComplete="name" value={f.full_name} onChange={bind('full_name')} /></label>
      <label>Password (8+ characters)<input type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={bind('password')} /></label>
      <CaptchaField onChange={setCaptchaToken} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" type="submit">Create account</button>
      <p className="small-text">Other users only see a random alias, like <code>Finder-7K2Q</code>.</p>
    </form>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const { user, reloadUser } = useAuth();
  const [state, setState] = useState({ status: 'working', message: '' });
  useEffect(() => {
    const token = params.get('token');
    if (!token) return setState({ status: 'error', message: 'Missing token.' });
    api.post('/auth/verify-email', { token })
      .then(() => { setState({ status: 'ok', message: 'Email verified.' }); if (user) reloadUser(); })
      .catch((e) => setState({ status: 'error', message: errorMessage(e) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="panel narrow">
      <h1>Verify email</h1>
      <p className={state.status === 'error' ? 'error' : ''}>{state.status === 'working' ? 'Verifying…' : state.message}</p>
      {state.status === 'ok' && <Link className="btn" to="/login">Sign in</Link>}
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const submit = async (e) => { e.preventDefault(); await api.post('/auth/forgot-password', { email }).catch(() => {}); setSent(true); };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Reset password</h1>
      {sent ? <p>If that email has an account, a reset link is on its way.</p> : (
        <>
          <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <button className="btn" type="submit">Send reset link</button>
        </>
      )}
    </form>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState({ ok: false, text: '' });
  const submit = async (e) => {
    e.preventDefault();
    try { await api.post('/auth/reset-password', { token: params.get('token'), password }); setMsg({ ok: true, text: 'Password updated.' }); }
    catch (err) { setMsg({ ok: false, text: errorMessage(err) }); }
  };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Choose a new password</h1>
      {!msg.ok && <label>New password<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
      {msg.text && <p className={msg.ok ? '' : 'error'} role="alert">{msg.text}</p>}
      {msg.ok ? <Link className="btn" to="/login">Sign in</Link> : <button className="btn" type="submit">Update password</button>}
    </form>
  );
}
