import React, { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';

/**
 * Toast system — minimal, pa varësi të jashtme.
 * API:
 *   const toast = useToast();
 *   toast.success('Mesazh');
 *   toast.error('Mesazh');
 *   toast.info('Mesazh');
 *   toast.dismiss(id);   // opsionale
 *
 * Auto-dismiss pas 4s default. Stack i shumëfishtë. Animation me Tailwind.
 * aria-live="polite" për screen readers; toast errori = role="alert".
 */

const ToastContext = createContext(null);

let idCounter = 0;
const nextId = () => ++idCounter;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const remove = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const add = useCallback((type, message, duration = 4000) => {
    const id = nextId();
    setToasts((prev) => [...prev, { id, type, message }]);
    if (duration > 0) {
      setTimeout(() => remove(id), duration);
    }
    return id;
  }, [remove]);

  // useMemo: i pastër, deps [add, remove]. add varet nga remove, kështu që
  // identiteti i objektit ndryshon vetëm kur ndryshojnë vërtet callback-et
  // (praktikisht: kurrë pas mount-it). Pa mutim gjatë render-it → siguri
  // në StrictMode (double-render) dhe consumers nuk ri-renderohen kot.
  const toastApi = useMemo(() => ({
    success: (msg, duration) => add('success', msg, duration),
    error:   (msg, duration) => add('error', msg, duration),
    info:    (msg, duration) => add('info', msg, duration),
    dismiss: remove,
  }), [add, remove]);

  return (
    <ToastContext.Provider value={toastApi}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={remove} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within <ToastProvider>');
  return ctx;
}

const ICONS  = { success: '✓', error: '✕', info: 'ℹ' };
const STYLES = {
  success: 'bg-emerald-500/95 border-emerald-400/30',
  error:   'bg-red-500/95 border-red-400/30',
  info:    'bg-slate-700/95 border-slate-500/30',
};

function ToastContainer({ toasts, onDismiss }) {
  return (
    <div
      className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 max-w-sm pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={() => onDismiss(t.id)} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onDismiss }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // Triggero entry animation pas mount-it (jo në të njëjtin tick).
    const t = setTimeout(() => setMounted(true), 10);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto rounded-xl border px-4 py-3 text-white text-sm font-medium shadow-2xl backdrop-blur-sm transition-all duration-300 ${STYLES[toast.type]} ${mounted ? 'translate-x-0 opacity-100' : 'translate-x-full opacity-0'}`}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-base font-bold flex-shrink-0">
          {ICONS[toast.type]}
        </span>
        <p className="flex-1 leading-snug break-words">{toast.message}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Mbyll njoftimin"
          className="flex-shrink-0 text-white/70 hover:text-white transition-colors ml-1"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
