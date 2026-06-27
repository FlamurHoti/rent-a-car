import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import apiPublic from '../../api/publicClient';
import { Car, Loader } from '../../components/Icons';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiPublic.post('/auth/forgot-password', { email });
      // Anti-enumeration: shfaq gjithmonë të njëjtin mesazh, pavarësisht
      // nëse emaili ekziston (server kthen 200 të njëjtë në të dyja rastet).
      setSubmitted(true);
    } catch (err) {
      // 429 (rate limit) kthen mesazh të dukshëm; çdo gjë tjetër mbetet gjenerike.
      setError(err.response?.data?.error || 'Diçka shkoi keq. Provoni përsëri.');
    } finally {
      setLoading(false);
    }
  }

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

          {submitted ? (
            <div className="text-center">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display animate-fade-in-up">
                Kontrolloni email-in tuaj
              </h1>
              <p className="mt-3 text-sm sm:text-base text-slate-400 animate-fade-in-up" style={{ animationDelay: '150ms' }}>
                Nëse ky email ekziston në sistem, do të merrni një link për rivendosjen e fjalëkalimit. Linku skadon për 30 minuta.
              </p>
              <Link to="/login" className="inline-block mt-8 text-primary-300 hover:text-primary-200 transition-colors text-sm font-medium">
                ← Kthehu te login
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white text-center font-display animate-fade-in-up" style={{ animationDelay: '150ms' }}>
                Harruat fjalëkalimin?
              </h1>
              <p className="mt-2 text-sm sm:text-base text-slate-400 text-center animate-fade-in-up" style={{ animationDelay: '250ms' }}>
                Shkruani email-in dhe ne do t'ju dërgojmë një link për ta rivendosur
              </p>

              <form onSubmit={handleSubmit} className="mt-8 space-y-5 stagger-form">
                {error && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-300 animate-fade-in">
                    {error}
                  </div>
                )}
                <label className="block animate-fade-in-up">
                  <span className="text-sm font-medium text-slate-300">Email</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    placeholder="ju@kompani.com"
                    className="w-full mt-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 focus:border-primary-400/50 transition-all duration-200 hover:bg-white/[0.08]"
                  />
                </label>
                <div className="animate-fade-in-up pt-1">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-primary-500/30 transition-all duration-300 hover:shadow-primary-500/50 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (<><Loader className="h-5 w-5 animate-spin" /> Duke dërguar...</>) : 'Dërgo link rivendosjeje'}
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
