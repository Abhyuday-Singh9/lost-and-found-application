import { Link } from 'react-router-dom';
import { useRealtime } from '../realtime/RealtimeContext.jsx';

export default function NotificationBell() {
  const { unread, connected } = useRealtime();
  return (
    <Link to="/notifications" className="bell" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title={connected ? 'Live' : 'Reconnecting…'}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" />
      </svg>
      {unread > 0 && <span className="badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      <span className="sr-only" aria-live="polite">{unread ? `${unread} unread notifications` : ''}</span>
    </Link>
  );
}
