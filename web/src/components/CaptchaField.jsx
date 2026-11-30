import { useEffect, useRef, useState } from 'react';

const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
const scriptId = 'cloudflare-turnstile-api';

export default function CaptchaField({ onChange }) {
  const container = useRef(null);
  const onChangeRef = useRef(onChange);
  const [loadError, setLoadError] = useState(false);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!siteKey) return undefined;
    let active = true;
    let rendered = false;
    let widgetId;
    const render = () => {
      if (!active || rendered || !window.turnstile || !container.current) return;
      rendered = true;
      widgetId = window.turnstile.render(container.current, {
        sitekey: siteKey,
        callback: (token) => onChangeRef.current(token),
        'expired-callback': () => onChangeRef.current(''),
        'error-callback': () => onChangeRef.current(''),
      });
    };

    let script = document.getElementById(scriptId);
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onerror = () => setLoadError(true);
      document.head.appendChild(script);
    }
    script.addEventListener('load', render);
    if (window.turnstile) render();

    return () => {
      active = false;
      script.removeEventListener('load', render);
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, []);

  if (!siteKey) {
    return import.meta.env.PROD ? <p className="error" role="alert">CAPTCHA is not configured.</p> : null;
  }
  return (
    <div>
      <div ref={container} />
      {loadError && <p className="error" role="alert">Could not load CAPTCHA. Check your connection and try again.</p>}
    </div>
  );
}
