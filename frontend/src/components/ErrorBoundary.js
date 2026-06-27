import React from 'react';
import { Link } from 'react-router-dom';

/**
 * React Error Boundary — kap render-time errors te subtree-i fëmijë.
 *
 * KUFIZIM I NJOHUR: NUK kap:
 *   - Async errors (fetch, setTimeout) — ato vazhdojnë përmes try/catch + toast.
 *   - Event handler errors — të njëjta, përmes try/catch në handler.
 *   - Errors brenda vetë ErrorBoundary (do propagohen tek parent boundary).
 * Burimi: React docs — Error Boundaries kapin gabime në lifecycle/render.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // pino vjen më vonë në backend; frontend logon në console me prefiks për filtrim.
    console.error('[UI][ERROR] Caught by ErrorBoundary:', error, info?.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="relative flex min-h-screen items-center justify-center px-4 py-8 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-primary-950 via-slate-900 to-slate-950" />
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute top-1/4 left-1/4 h-[400px] w-[400px] rounded-full bg-red-500/10 blur-[120px] animate-blob" />
          <div className="absolute bottom-1/4 right-1/4 h-[300px] w-[300px] rounded-full bg-accent-400/10 blur-[100px] animate-blob" style={{ animationDelay: '2s' }} />
        </div>
        <div className="relative w-full max-w-md animate-scale-in">
          <div className="rounded-3xl glass-dark p-6 sm:p-10 shadow-glow text-center">
            <div className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/20 border border-red-500/30 mb-4">
              <svg className="h-8 w-8 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h1 className="text-2xl font-extrabold text-white font-display">Diçka shkoi keq</h1>
            <p className="mt-3 text-sm text-slate-400">
              Faqja hasi në një gabim të papritur. Provoni përsëri ose kthehuni në fillim.
            </p>
            <div className="mt-6 flex flex-col sm:flex-row justify-center gap-3">
              <button
                onClick={this.handleRetry}
                className="rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-primary-500/30 hover:shadow-primary-500/50 transition-all"
              >
                Provo përsëri
              </button>
              <Link
                to="/"
                onClick={this.handleRetry}
                className="rounded-xl bg-white/[0.06] border border-white/10 px-6 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.08] transition-all"
              >
                Kthehu në fillim
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
