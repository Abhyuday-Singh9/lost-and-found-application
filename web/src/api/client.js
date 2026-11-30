import axios from 'axios';

let accessToken = null;
let onAuthLost = null;
export const setAccessToken = (t) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const setOnAuthLost = (fn) => { onAuthLost = fn; };

export const api = axios.create({ baseURL: '/api', withCredentials: true });

api.interceptors.request.use((cfg) => {
  if (accessToken) cfg.headers.Authorization = `Bearer ${accessToken}`;
  return cfg;
});

// One refresh at a time (rotation + reuse detection would otherwise log the user out).
let refreshing = null;
export function refreshSession() {
  refreshing ||= axios
    .post('/api/auth/refresh', null, { withCredentials: true })
    .then((r) => { setAccessToken(r.data.accessToken); return r.data; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

api.interceptors.response.use(
  (r) => r,
  async (err) => {
    const { config, response } = err;
    if (response?.status === 401 && config && !config._retry && !/^\/auth\/(login|register|refresh|logout)/.test(config.url)) {
      config._retry = true;
      try {
        await refreshSession();
        return api(config);
      } catch {
        setAccessToken(null);
        onAuthLost?.();
      }
    }
    return Promise.reject(err);
  },
);

export function errorMessage(err) {
  const e = err?.response?.data?.error;
  if (!e) return err?.message || 'Something went wrong.';
  if (e.details?.length) return `${e.message} ${e.details.map((d) => `${d.path}: ${d.message}`).join('; ')}`;
  return e.message;
}
