import { useState, useEffect, useCallback } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import apiPublic from '../../api/publicClient';
import { Car, CheckCircle, Loader, ChevronLeft, Calendar, Phone as PhoneIcon, Fuel, Gauge, Shield, Star, MapPin } from '../../components/Icons';
import Button from '../../components/ui/Button';
import { FUEL_LABELS as FUEL, TRANS_LABELS as TRANS } from '../../constants';

const PHONE_REGEX = /^\+?[0-9\s\-(). ]{7,20}$/;

// URL search-params mund të vijnë në formë datetime-local (YYYY-MM-DDTHH:mm)
// nga faqet e mëparshme; reduktoji në YYYY-MM-DD për <input type="date">.
function toDateOnly(s) {
  return s && s.length >= 10 ? s.slice(0, 10) : (s || '');
}

function daysBetween(start, end) {
  if (!start || !end) return 0;
  const s = new Date(start), e = new Date(end);
  if (isNaN(s) || isNaN(e) || e <= s) return 0;
  return Math.max(1, Math.ceil((e - s) / 86_400_000));
}

export default function BookCar() {
  const { companyId, carId } = useParams();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState({ company: null, car: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [reservation, setReservation] = useState(null);
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [form, setForm] = useState({
    customerName:  '',
    customerPhone: '',
    customerEmail: '',
    startDate:     toDateOnly(searchParams.get('startDate') || ''),
    endDate:       toDateOnly(searchParams.get('endDate')   || ''),
    notes:         '',
  });

  const loadCar = useCallback((signal) => {
    setLoading(true); setError(null);
    apiPublic.get(`/public/companies/${companyId}/cars/${carId}`, { signal })
      .then((res) => setData(res.data))
      .catch((err) => { if (err.name !== 'CanceledError') setError(err.response?.data?.error || 'Gabim në rrjet.'); })
      .finally(() => setLoading(false));
  }, [companyId, carId]);

  useEffect(() => {
    const c = new AbortController();
    loadCar(c.signal);
    return () => c.abort();
  }, [loadCar]);

  // ── Date validation (live, e butë) ──────────────────────────────────────────
  const today = new Date().toISOString().slice(0, 10);
  const days = daysBetween(form.startDate, form.endDate);
  const datesInPast    = !!form.startDate && form.startDate < today;
  const datesInverted  = !!form.startDate && !!form.endDate && form.endDate <= form.startDate;
  const datesValid     = days > 0 && !datesInPast && !datesInverted;

  // Çmimi total live për UX. Server-i ribllogarit dhe është burimi i vërtetës —
  // ky është vetëm preview.
  const total = data.car && datesValid ? Number(data.car.pricePerDay) * days : 0;

  const handleSubmit = (e) => {
    e.preventDefault(); setSubmitError(null);
    if (!form.customerName.trim() || !form.customerPhone.trim() || !form.startDate || !form.endDate)
      return setSubmitError('Ju lutem plotësoni emrin, telefonin dhe datat.');
    if (!PHONE_REGEX.test(form.customerPhone.trim()))
      return setSubmitError('Numri i telefonit nuk është i vlefshëm.');
    if (!datesValid)
      return setSubmitError('Datat nuk janë të vlefshme. Kontrolloni periudhën.');
    if (!termsAccepted)
      return setSubmitError('Pranoni kushtet për të vazhduar.');

    setSubmitting(true);
    apiPublic.post('/public/reservations', {
      companyId, carId,
      customerName:  form.customerName.trim(),
      customerPhone: form.customerPhone.trim(),
      customerEmail: form.customerEmail.trim() || undefined,
      startDate:     form.startDate,
      endDate:       form.endDate,
      notes:         form.notes.trim() || undefined,
    }).then((res) => setReservation(res.data))
      .catch((err) => setSubmitError(err.response?.data?.error || 'Rezervimi dështoi. Provoni përsëri.'))
      .finally(() => setSubmitting(false));
  };

  // ── Loading ─────────────────────────────────────────────────────────────────
  if (loading) return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
      <Loader className="h-10 w-10 animate-spin text-primary-500" />
      <p className="text-sm text-slate-400 animate-pulse-soft">Duke ngarkuar...</p>
    </div>
  );

  // ── Error ───────────────────────────────────────────────────────────────────
  if (error || !data.car) return (
    <div className="max-w-md mx-auto text-center py-20 animate-scale-in">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 mx-auto mb-4">
        <Car className="h-8 w-8 text-slate-300" />
      </div>
      <p className="text-lg font-semibold text-slate-700 mb-1">
        {error ? 'Diçka shkoi keq' : 'Makina nuk u gjet'}
      </p>
      <p className="text-sm text-slate-400 mb-6">
        {error || 'Mund të jetë rezervuar tashmë ose hequr nga kompania.'}
      </p>
      <div className="flex justify-center gap-2">
        {error && <Button onClick={loadCar} variant="ghost">Provo përsëri</Button>}
        <Link to={`/marketplace/${companyId}`}><Button variant="secondary">Kthehu te kompania</Button></Link>
      </div>
    </div>
  );

  // ── SUCCESS ─────────────────────────────────────────────────────────────────
  if (reservation) return <SuccessScreen reservation={reservation} car={data.car} company={data.company} companyId={companyId} customerPhone={form.customerPhone} customerEmail={form.customerEmail} />;

  // ── BOOKING ─────────────────────────────────────────────────────────────────
  const { company, car } = data;

  return (
    <div className="space-y-6 pb-10 lg:pb-6">
      {/* Back */}
      <Link to={`/marketplace/${companyId}`}
        className="inline-flex items-center gap-1 text-sm font-medium text-slate-400 hover:text-primary-600 transition-colors group animate-fade-in">
        <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
        Kthehu te {company?.name}
      </Link>

      <div className="grid gap-6 lg:gap-8 lg:grid-cols-5">

        {/* ── Left column ─────────────────────────────────────────────────── */}
        <div className="lg:col-span-3 space-y-5">
          <CarHero car={car} />

          <div className="flex flex-wrap items-baseline justify-between gap-3 animate-fade-in-up">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-display">
                {car.brand} {car.model}
              </h1>
              <p className="text-slate-400 mt-0.5 text-sm">{car.year} · Targa {car.plateNumber}</p>
            </div>
            <p className="text-lg sm:text-xl font-bold text-slate-900">
              €{Number(car.pricePerDay).toFixed(0)}
              <span className="text-sm font-normal text-slate-400">/ditë</span>
            </p>
          </div>

          {/* Specs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 animate-fade-in-up">
            {[
              { icon: Fuel,     label: 'Karburanti',    value: FUEL[car.fuelType] },
              { icon: Gauge,    label: 'Transmisioni',  value: TRANS[car.transmission] },
              { icon: Calendar, label: 'Viti',          value: car.year },
              { icon: Star,     label: 'Çmimi',         value: `€${Number(car.pricePerDay).toFixed(0)}/ditë` },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 text-center hover:border-slate-300 transition-colors">
                <Icon className="h-5 w-5 text-primary-500 mx-auto mb-2" />
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">{label}</p>
                <p className="text-sm font-bold text-slate-900 mt-1">{value}</p>
              </div>
            ))}
          </div>

          {/* Host card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 animate-fade-in-up">
            <p className="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3">
              Kompania që e jep me qira
            </p>
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-primary-500 to-primary-600 text-white shadow-md shadow-primary-500/20">
                <Car className="h-6 w-6" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-900 truncate">{company?.name}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-sm text-slate-500">
                  {company?.address && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{company.address}</span>}
                  {company?.phone   && <span className="flex items-center gap-1"><PhoneIcon className="h-3.5 w-3.5" />{company.phone}</span>}
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
              <span className="flex items-center gap-1.5"><Shield      className="h-4 w-4 text-emerald-500" />Kompani e verifikuar</span>
              <span className="flex items-center gap-1.5"><CheckCircle className="h-4 w-4 text-emerald-500" />Anulim falas</span>
            </div>
          </div>
        </div>

        {/* ── Right column — booking card (sticky on lg) ──────────────────── */}
        <div className="lg:col-span-2 animate-fade-in-up" style={{ animationDelay: '120ms' }}>
          <div className="lg:sticky lg:top-24 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">

            {/* Price header */}
            <div className="text-center pb-5 mb-5 border-b border-slate-100">
              <p className="text-3xl sm:text-4xl font-extrabold text-slate-900 font-display">
                €{Number(car.pricePerDay).toFixed(0)}
                <span className="text-base font-normal text-slate-400 ml-1">/ditë</span>
              </p>
              {datesValid ? (
                <p className="text-sm text-slate-500 mt-2 animate-fade-in">
                  {days} ditë × €{Number(car.pricePerDay).toFixed(0)} =
                  <span className="ml-1 font-bold text-slate-900">€{total.toFixed(2)}</span>
                </p>
              ) : (
                <p className="text-sm text-slate-400 mt-2">Zgjidh datat për të parë totalin</p>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="grid grid-cols-2 gap-3">
                <DateField  label="Marrja" value={form.startDate} min={today}
                  onChange={(v) => setForm((f) => ({ ...f, startDate: v }))} />
                <DateField  label="Kthimi" value={form.endDate} min={form.startDate || today}
                  onChange={(v) => setForm((f) => ({ ...f, endDate: v }))} />
              </div>

              {(datesInPast || datesInverted) && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 animate-fade-in" role="status">
                  {datesInPast
                    ? 'Data e marrjes duhet të jetë sot ose në të ardhmen.'
                    : 'Data e kthimit duhet të jetë pas datës së marrjes.'}
                </p>
              )}

              <FormField label="Emri i plotë" value={form.customerName} placeholder="Emri Mbiemri" required
                onChange={(v) => setForm((f) => ({ ...f, customerName: v }))} />

              <div className="grid grid-cols-2 gap-3">
                <FormField label="Telefoni" type="tel" value={form.customerPhone} placeholder="+383 44..." required
                  onChange={(v) => setForm((f) => ({ ...f, customerPhone: v }))} />
                <FormField label="Email" type="email" optional value={form.customerEmail} placeholder="ju@example.com"
                  onChange={(v) => setForm((f) => ({ ...f, customerEmail: v }))} />
              </div>

              <FormField label="Shënime" type="textarea" optional value={form.notes} placeholder="Kërkesa të veçanta..."
                onChange={(v) => setForm((f) => ({ ...f, notes: v }))} />

              <label className="flex items-start gap-3 cursor-pointer select-none p-3 rounded-xl bg-slate-50 border border-slate-200 hover:border-primary-200 transition-colors">
                <input type="checkbox" checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-primary-500" />
                <span className="text-xs text-slate-500 leading-snug">
                  Pranoj kushtet e qirasë. Kompania do të më kontaktojë për konfirmim.
                </span>
              </label>

              {submitError && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-600 animate-fade-in" role="alert">
                  {submitError}
                </p>
              )}

              <button type="submit" disabled={submitting || !termsAccepted}
                className="w-full flex items-center justify-center gap-2 rounded-2xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] px-6 py-4 text-base font-semibold text-white shadow-md transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-slate-900 focus:outline-none focus:ring-4 focus:ring-slate-900/15">
                {submitting
                  ? <><Loader className="h-5 w-5 animate-spin" />Duke procesuar...</>
                  : <>Rezervo tani{datesValid && <span className="opacity-75">· €{total.toFixed(2)}</span>}</>}
              </button>

              <p className="text-center text-xs text-slate-400 flex items-center justify-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-emerald-500" /> Pa tarifa të fshehura · Anulim falas
              </p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Helper components
// ═══════════════════════════════════════════════════════════════════════════════

function CarHero({ car }) {
  return (
    <div className="rounded-3xl overflow-hidden bg-slate-100 h-64 sm:h-80 lg:h-96 relative animate-fade-in-up">
      {car.imageUrl ? (
        <img src={car.imageUrl} alt={`${car.brand} ${car.model}`}
          className="h-full w-full object-cover"
          onError={(e) => { e.target.style.display = 'none'; e.target.nextSibling.style.display = 'flex'; }} />
      ) : null}
      <div className={`${car.imageUrl ? 'hidden' : 'flex'} h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-50`}>
        <Car className="h-24 w-24 text-slate-200" />
      </div>
      <div className="absolute bottom-4 left-4 flex gap-2">
        <span className="rounded-full bg-white/95 backdrop-blur-sm px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm">{FUEL[car.fuelType]}</span>
        <span className="rounded-full bg-white/95 backdrop-blur-sm px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm">{TRANS[car.transmission]}</span>
      </div>
    </div>
  );
}

function DateField({ label, value, onChange, min }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 mb-1.5 uppercase tracking-wider">{label}</label>
      <input type="date" value={value} min={min} required
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-400 transition" />
    </div>
  );
}

function FormField({ label, value, onChange, placeholder, type = 'text', required, optional }) {
  const klass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-400 transition";
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 mb-1.5 uppercase tracking-wider">
        {label} {optional && <span className="font-normal text-slate-400 normal-case tracking-normal">(opsionale)</span>}
      </label>
      {type === 'textarea'
        ? <textarea value={value} rows={2} placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            className={`${klass} min-h-[64px] resize-none`} />
        : <input type={type} value={value} placeholder={placeholder} required={required}
            onChange={(e) => onChange(e.target.value)}
            className={klass} />}
    </div>
  );
}

function SuccessScreen({ reservation, car, company, companyId, customerPhone, customerEmail }) {
  const s   = new Date(reservation.startDate);
  const en  = new Date(reservation.endDate);
  const d   = Math.max(1, Math.ceil((en - s) / 86_400_000));
  const ref = reservation.id.slice(-8).toUpperCase();
  // Banner amber vetëm nëse user-i dha email DHE konfirmimi NUK u dërgua.
  // SKIPPED pa email = sjellje e pritur, mos alarmo.
  const showEmailWarning = !!customerEmail && reservation.emailStatus && reservation.emailStatus !== 'SENT';
  const fmt = (date) => date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div className="max-w-xl mx-auto py-6 sm:py-10 animate-scale-in">
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 text-center shadow-sm">
        <div className="flex justify-center mb-5">
          <div className="h-20 w-20 rounded-full bg-emerald-50 flex items-center justify-center animate-bounce-in">
            <CheckCircle className="h-10 w-10 text-emerald-500" />
          </div>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-display">Rezervimi u konfirmua</h2>
        <p className="mt-2 text-slate-500">
          <strong className="text-slate-700">{company?.name}</strong> do t'ju kontaktojë në
          <strong className="text-slate-700"> {customerPhone}</strong>
        </p>

        <div className="mt-6 inline-flex flex-col items-center gap-1 rounded-2xl bg-slate-50 border border-slate-200 px-6 py-4">
          <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Referenca</span>
          <span className="font-mono text-2xl font-bold text-slate-900">{ref}</span>
        </div>

        {showEmailWarning && (
          <div className="mt-5 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800 text-left">
            <strong>Konfirmimi me email mund të vonohet.</strong> Ruani këtë numër reference — kompania do t'ju kontaktojë në telefon.
          </div>
        )}

        <div className="mt-6 rounded-2xl bg-slate-50 p-5 text-left text-sm space-y-3">
          <Row label="Makina"      value={`${car.brand} ${car.model}`} />
          <Row label="Marrja"      value={fmt(s)} />
          <Row label="Kthimi"      value={fmt(en)} />
          <Row label="Kohëzgjatja" value={`${d} ditë`} />
          <div className="flex justify-between items-baseline border-t border-slate-200 pt-3">
            <span className="font-semibold text-slate-700">Totali</span>
            <span className="text-2xl font-extrabold text-slate-900 font-display">€{Number(reservation.totalPrice).toFixed(2)}</span>
          </div>
        </div>

        <div className="mt-6 flex flex-col sm:flex-row justify-center gap-3">
          <Link to={`/marketplace/${companyId}`}><Button variant="ghost"     className="w-full sm:w-auto">Rezervo një tjetër</Button></Link>
          <Link to="/marketplace">                <Button variant="secondary" className="w-full sm:w-auto">Faqja kryesore</Button></Link>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-slate-400">{label}</span>
      <span className="font-medium text-slate-700 text-right">{value}</span>
    </div>
  );
}
