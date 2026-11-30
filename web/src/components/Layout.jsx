import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { api, errorMessage } from '../api/client.js';
import NotificationBell from './NotificationBell.jsx';

export function RingMark() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="13" cy="13" r="11" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" />
      <circle cx="13" cy="13" r="4" fill="currentColor" />
    </svg>
  );
}

function VerifyBanner() {
  const { user } = useAuth();
  const [msg, setMsg] = useState('');
  if (!user || user.email_verified) return null;
  const resend = async () => {
    try { await api.post('/auth/resend-verification'); setMsg('Verification email sent.'); }
    catch (e) { setMsg(errorMessage(e)); }
  };
  return (
    <div className="banner" role="status">
      Verify your email to report items.{' '}
      <button className="linklike" onClick={resend}>Resend link</button> {msg && <span>{msg}</span>}
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand"><RingMark /> Lost &amp; Found</Link>
        <nav>
          <NavLink to="/search">Browse</NavLink>
          <NavLink to="/map">Map</NavLink>
          <NavLink to="/report/lost">I lost something</NavLink>
          <NavLink to="/report/found">I found something</NavLink>
          {user && <NavLink to="/my-items">My items</NavLink>}
          {user && <NavLink to="/matches">Matches</NavLink>}
          {user && <NavLink to="/claims">My claims</NavLink>}
          {user && <NotificationBell />}
        </nav>
        <div className="who">
          {user ? (
            <>
              <span className="alias" title="Other people only ever see this alias">{user.alias}</span>
              <button className="ghost" onClick={async () => { await logout(); nav('/'); }}>Sign out</button>
            </>
          ) : (
            <>
              <Link to="/login">Sign in</Link>
              <Link to="/register" className="btn small">Create account</Link>
            </>
          )}
        </div>
      </header>
      <VerifyBanner />
      <main className="page"><Outlet /></main>
    </>
  );
}
