import React, { useState, useMemo } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import apiPublic from '../../api/publicClient';
import { Car, Loader } from '../../components/Icons';

/**
 * Password policy IDENTIK me register() / forgot-password (backend): min 8,
 * uppercase + lowercase + digit. Replikohet këtu vetëm për feedback të hershëm UI;
 * verifikimi i vërtetë mbetet në server.
 */
function validatePolicy(p) {
  if (!p || p.length < 8) return 'Fjalëkalimi duhet të jetë së paku 8 karaktere.';
  if (!/[A-Z]/.test(p))   return 'Fjalëkalimi duhet të përmbajë një shkronjë të madhe.';
  if (!/[a-z]/.test(p))   return 'Fjalëkalimi duhet të përmbajë një shkronjë të vogël.';
  if (!/\d/.test(p))      return 'Fjalëkalimi duhet të përmbajë një numër.';
  return null;
}

export default function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = useMemo(() => params.get('token') || '', [params]);

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const policyErr = validatePolicy(password);
    if (policyErr) { setError(policyErr); return; }
    if (password !== confirm) { setError('Fjalëkalimet nuk përputhen.'); return; }

    setLoading(true);
    try {
      await apiPublic.post('/auth/reset-password', { token, newPassword: password });
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 2000);
    } catch (err) {
      // Server kthen mesazh gjenerik për të gjitha rastet (token mungon /
      // skaduar / i përdorur) — anti-enumeration mbi vlefshmërinë e tokenit.
      setError(err.response?.data?.error || 'Linku është i pavlefshëm ose ka skaduar.');
    } finally {
      setLoading(false);
    }
  }

  const TokenMissing = (
    <div className="text-center">
      <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display">Linku është i pavlefshëm</h1>
      <p className="mt-3 text-sm text-slate-400">Linku i rivendosjes nuk u gjet ose është i prishur.</p>
      <Link to="/forgot-password" className="inline-block mt-8 text-primary-300 hover:text-primary-200 transition-colors text-sm font-medium">
        ← Kërko link të ri
      </Link>
    </div>
  );

  const SuccessScreen = (
    <div className="text-center">
      <div className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/20 border border-emerald-500/30 mb-4">
        <svg className="h-8 w-8 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      </div>
      <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display">Fjalëkalimi u rivendos!</h1>
      <p className="mt-3 text-sm text-slate-400">Po ridrejtoheni te login...</p>
    </div>
  );

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-8 overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-primary-950 via-slate-900 to-slate-950" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute top-1/4 left-1/4 h-[400px] w-[400px] rounded-full bg-primary-500/15 blur-[120px] animate-blob" />
        <div className="absolute bottom-1/4 right-1/4 h-[300px] w-[300px] rounded-full bg-accent-400/10 blur-[100px] animate-blob" style={{ animationDelay: '2s' }} />
      </div>

      <div className="relative w-full max-w-md animate-scale-in">
        <div className="rounded-3xl glass-dark p-6 sm:p-10 shadow-glow">
          <div className="flex items-center justify-center mb-8 animate-bounce-in">
            <div className="relative">
              <div className="absolute inset-0 rounded-2xl bg-primary-500/30 blur-xl" />
              <span className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-500 to-primary-600 text-white shadow-2xl shadow-primary-500/40">
                <Car className="h-8 w-8" />
              </span>
            </div>
          </div>

          {!token ? TokenMissing : done ? SuccessScreen : (
            <>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white text-center font-display animate-fade-in-up" style={{ animationDelay: '150ms' }}>
                Rivendos fjalëkalimin
              </h1>
              <p className="mt-2 text-sm sm:text-base text-slate-400 text-center animate-fade-in-up" style={{ animationDelay: '250ms' }}>
                Shkruani fjalëkalimin e ri
              </p>

              <form onSubmit={handleSubmit} className="mt-8 space-y-5 stagger-form">
                {error && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-300 animate-fade-in">
                    {error}
                  </div>
                )}
                <label className="block animate-fade-in-up">
                  <span className="text-sm font-medium text-slate-300">Fjalëkalimi i ri</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    className="w-full mt-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 focus:border-primary-400/50 transition-all duration-200 hover:bg-white/[0.08]"
                  />
                  <span className="block mt-1.5 text-xs text-slate-500">
                    Min 8 karaktere, me shkronjë të madhe, të vogël dhe numër.
                  </span>
                </label>
                <label className="block animate-fade-in-up">
                  <span className="text-sm font-medium text-slate-300">Konfirmo fjalëkalimin</span>
                  <input
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    className="w-full mt-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 focus:border-primary-400/50 transition-all duration-200 hover:bg-white/[0.08]"
                  />
                </label>
                <div className="animate-fade-in-up pt-1">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-primary-500/30 transition-all duration-300 hover:shadow-primary-500/50 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (<><Loader className="h-5 w-5 animate-spin" /> Duke rivendosur...</>) : 'Rivendos fjalëkalimin'}
                  </button>
                </div>
              </form>

              <p className="mt-8 text-center text-sm text-slate-400 animate-fade-in" style={{ animationDelay: '500ms' }}>
                <Link to="/login" className="font-semibold text-primary-300 transition-all duration-300 hover:text-primary-200">
                  ← Kthehu te login
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
