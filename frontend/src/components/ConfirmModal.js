import React, { useEffect, useRef } from 'react';

/**
 * Modal për konfirmim destruktiv (fshirje, etj).
 * State-based te faqja thirrëse — më e thjeshtë me React patterns ekzistues
 * se promise-based (që do kërkonte hook + portal).
 *
 * Mbyllje: butoni Anulo, Esc, click jashtë modal-it.
 * Fokus: vendoset në butonin Konfirmo kur hapet (focus-trap minimal).
 * a11y: role="dialog", aria-modal, aria-labelledby.
 *
 * @param {Object} props
 * @param {boolean} props.open
 * @param {string}  props.title
 * @param {string}  props.message
 * @param {string=} props.confirmLabel
 * @param {string=} props.cancelLabel
 * @param {boolean=} props.destructive — true → buton i kuq
 * @param {() => void} props.onConfirm
 * @param {() => void} props.onCancel
 */
export default function ConfirmModal({
  open,
  title = 'Konfirmo veprimin',
  message,
  confirmLabel = 'Konfirmo',
  cancelLabel = 'Anulo',
  destructive = false,
  onConfirm,
  onCancel,
}) {
  const confirmBtnRef = useRef(null);

  // Fokus në Konfirmo kur modal-i hapet.
  useEffect(() => {
    if (open && confirmBtnRef.current) confirmBtnRef.current.focus();
  }, [open]);

  // Esc = anulo.
  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  // Mos render-o kur i mbyllur (parandalon konsumim DOM të panevojshëm).
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={onCancel}
    >
      <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-md rounded-3xl glass-dark p-6 sm:p-8 shadow-glow animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-4">
          <div className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl ${destructive ? 'bg-red-500/20 border border-red-500/30' : 'bg-primary-500/20 border border-primary-500/30'}`}>
            <svg className={`h-6 w-6 ${destructive ? 'text-red-400' : 'text-primary-400'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4a2 2 0 00-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <h2 id="confirm-modal-title" className="text-lg font-bold text-white">{title}</h2>
            <p className="mt-1 text-sm text-slate-300 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl bg-white/[0.06] border border-white/10 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-white/[0.08] transition-all"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            ref={confirmBtnRef}
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-lg transition-all ${
              destructive
                ? 'bg-gradient-to-r from-red-600 to-red-500 shadow-red-500/30 hover:shadow-red-500/50'
                : 'bg-gradient-to-r from-primary-600 to-primary-500 shadow-primary-500/30 hover:shadow-primary-500/50'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
