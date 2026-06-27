import axios from 'axios';
import { getAccessToken, setAccessToken, clearAccessToken } from './tokenStore';

const API_BASE = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_BASE,
  headers: { 'Content-Type': 'application/json' },
  // Refresh-token vjen si httpOnly cookie cross-domain — withCredentials
  // detyron browser-in ta dërgojë te kërkesat /auth/refresh dhe /auth/logout.
  // Backend-i kontrollon origin allow-list para se të lejojë.
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// ─────────────────────────────────────────────────────────────────────────────
// Single-flight /auth/refresh
//
// Të dy AuthProvider mount-i dhe response interceptor-i (401) e thirrin këtë.
// Nëse një refresh është "in-flight", të dy consumer-at ndajnë të njëjtin
// promise — që mos prodhojnë 2 /refresh paralel (do triggeronte reuse-detection
// te backend dhe do revokonte familjen e refresh-token-it pa shkak).
// ─────────────────────────────────────────────────────────────────────────────

let refreshInFlight = null;

export function refreshSession() {
  if (!refreshInFlight) {
    refreshInFlight = api
      .post('/auth/refresh')
      .then((res) => {
        const newToken = res.data?.accessToken || res.data?.token;
        if (newToken) setAccessToken(newToken);
        return res.data;
      })
      .finally(() => {
        // Liro slot-in pasi refresh të mbarojë (ok ose jo) — që një 401 i ardhshëm
        // të mund të provojë sërish.
        setTimeout(() => { refreshInFlight = null; }, 0);
      });
  }
  return refreshInFlight;
}

function clearSessionAndRedirect() {
  clearAccessToken();
  if (window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config;
    const status = err.response?.status;

    // Vetëm 401 jo nga vetë /auth/refresh (që mos krijojmë loop).
    const isRefreshCall = original?.url?.includes('/auth/refresh');
    const isLoginCall   = original?.url?.includes('/auth/login');
    if (status !== 401 || !original || original._retry || isRefreshCall || isLoginCall) {
      if (status === 401 && !isLoginCall) clearSessionAndRedirect();
      return Promise.reject(err);
    }

    original._retry = true;

    try {
      await refreshSession();
      const newToken = getAccessToken();
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
      }
      return api(original);
    } catch (refreshErr) {
      clearSessionAndRedirect();
      return Promise.reject(refreshErr);
    }
  }
);

export default api;
