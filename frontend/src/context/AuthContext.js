import React, { createContext, useContext, useState, useEffect } from 'react';
import api, { refreshSession } from '../api/client';
import { setAccessToken, clearAccessToken } from '../api/tokenStore';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Mount: provo /auth/refresh duke përdorur httpOnly refresh-cookie që mund jetë
  // ende valide nga sesioni i kaluar. Sukses → access-token rivendoset në memorie
  // dhe /me kthen user data. Dështim (401) → user mbetet null, ProtectedRoute
  // redirekton te /login. Kjo është dera e vetme që kalon "kosht-in" e një
  // round-trip-i në mount, koshti i pranueshëm për mbrojtjen XSS.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        await refreshSession();
        const meRes = await api.get('/auth/me', { signal: controller.signal });
        if (!controller.signal.aborted) setUser(meRes.data.user);
      } catch (err) {
        if (err.name === 'CanceledError') return;
        clearAccessToken();
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);

  const login = async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password });
    setAccessToken(data.accessToken || data.token);
    setUser(data.user);
    return data;
  };

  const register = async (payload) => {
    const { data } = await api.post('/auth/register', payload);
    setAccessToken(data.accessToken || data.token);
    setUser(data.user);
    return data;
  };

  const logout = async () => {
    // Best-effort: thirr backend që refresh-token cookie të revokohet + fshihet.
    // Nëse dështon (offline / 5xx), pastro sesionin lokal gjithsesi.
    try { await api.post('/auth/logout'); } catch { /* ignore — local cleanup mjafton */ }
    clearAccessToken();
    setUser(null);
  };

  const value = { user, loading, login, register, logout };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
