const nodemailer = require('nodemailer');
const logger = require('./logger');

/**
 * Statuset e dërgimit, të kthyera nga çdo funksion email.
 * SENT     — dërgimi ka pranuar nga SMTP server.
 * FAILED   — dërgimi u tentua por dështoi (transient ose permanent).
 * SKIPPED  — u anashkalua qëllimisht (SMTP s'është konfiguruar, ose s'ka adresë).
 */
const EMAIL_STATUS = Object.freeze({
  SENT: 'SENT',
  FAILED: 'FAILED',
  SKIPPED: 'SKIPPED',
});

function isEmailEnabled() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: parseInt(process.env.SMTP_PORT || '587', 10) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

/** Escape user-controlled strings before inserting into HTML templates. */
function esc(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─────────────────────────────────────────────────────────────────────────────
// Structured logging me pino. Çdo log përmban event=email_* për filtrim
// të lehtë. Nëse caller-i kalon requestId, child logger e bashkëngjit
// automatikisht në çdo rresht — që logjet fire-and-forget të email-it të
// lidhen me kërkesën origjinale (HTTP response mund të ketë mbaruar tashmë).
// ─────────────────────────────────────────────────────────────────────────────

function emailLogger(ctx) {
  return ctx.requestId ? logger.child({ requestId: ctx.requestId }) : logger;
}

function logEmailSent(ctx) {
  emailLogger(ctx).info(
    { event: 'email_sent', kind: ctx.kind, to: ctx.to, refId: ctx.refId },
    'email_sent'
  );
}

function logEmailFailure(ctx, err) {
  const reason = err && err.message ? err.message.replace(/\s+/g, ' ').slice(0, 200) : 'unknown';
  const code = (err && err.code) || 'n/a';
  emailLogger(ctx).error(
    { event: 'email_failed', kind: ctx.kind, to: ctx.to, refId: ctx.refId, code, reason },
    'email_failed'
  );
}

function logEmailSkipped(ctx, reason) {
  emailLogger(ctx).warn(
    { event: 'email_skipped', kind: ctx.kind, to: ctx.to || null, refId: ctx.refId, reason },
    'email_skipped'
  );
}

/**
 * Thirret nga server.js në startup. Në PROD pa SMTP → log CRITICAL që dev/ops
 * ta dinë menjëherë; në DEV → vetëm warning informativ.
 */
function verifyEmailConfigOnStartup() {
  if (isEmailEnabled()) {
    logger.info(
      { event: 'email_config_ok', host: process.env.SMTP_HOST, port: process.env.SMTP_PORT || '587' },
      'smtp_configured'
    );
    return true;
  }
  if (process.env.NODE_ENV === 'production') {
    logger.error(
      { event: 'email_config_missing', severity: 'critical' },
      'SMTP NOT configured in PRODUCTION — no emails will be sent. Set SMTP_HOST, SMTP_USER, SMTP_PASS env vars.'
    );
  } else {
    logger.warn(
      { event: 'email_config_missing' },
      'SMTP not configured (dev mode) — emails will be skipped.'
    );
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Funksionet e dërgimit — çdo një kthen EMAIL_STATUS string (asnjë throw).
// Caller-i nuk ka nevojë për try/catch shtesë.
//
// requestId është OPSIONAL: kur kalohet, çdo log i emit-uar nga këto funksione
// (që mund të ekzekutohen pas-response për fire-and-forget calls) do të
// bashkëngjet me requestId-në origjinale të kërkesës.
// ─────────────────────────────────────────────────────────────────────────────

async function sendBookingConfirmation({ reservation, car, company, requestId }) {
  const ctx = { kind: 'booking_confirmation', to: reservation.customerEmail, refId: reservation.id, requestId };

  if (!isEmailEnabled()) {
    logEmailSkipped(ctx, 'SMTP not configured');
    return EMAIL_STATUS.SKIPPED;
  }
  if (!reservation.customerEmail) {
    logEmailSkipped(ctx, 'no customer email provided');
    return EMAIL_STATUS.SKIPPED;
  }

  const start = new Date(reservation.startDate).toLocaleString();
  const end = new Date(reservation.endDate).toLocaleString();
  const refCode = reservation.id.slice(-8).toUpperCase();

  const html = `
    <div style="font-family:sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="color:#6366f1">Booking request received</h2>
      <p>Hi <strong>${esc(reservation.customerName)}</strong>,</p>
      <p>Your booking request for <strong>${esc(car.brand)} ${esc(car.model)}</strong> at <strong>${esc(company.name)}</strong> has been received.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px">
        <tr><td style="padding:6px 0;color:#64748b">Reference</td><td><strong style="font-family:monospace">${esc(refCode)}</strong></td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Car</td><td>${esc(car.brand)} ${esc(car.model)} (${esc(car.plateNumber)})</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Pick-up</td><td>${esc(start)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Return</td><td>${esc(end)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Total</td><td><strong>&euro;${Number(reservation.totalPrice).toFixed(2)}</strong></td></tr>
        ${company.phone ? `<tr><td style="padding:6px 0;color:#64748b">Company phone</td><td>${esc(company.phone)}</td></tr>` : ''}
      </table>
      <p style="color:#64748b;font-size:13px">The company will contact you to confirm. Please keep your reference number: <strong style="font-family:monospace">${esc(refCode)}</strong></p>
    </div>
  `;

  try {
    const transporter = createTransporter();
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@rentacar.com',
      to: reservation.customerEmail,
      subject: `Booking request #${refCode} — ${car.brand} ${car.model}`,
      html,
    });
    logEmailSent(ctx);
    return EMAIL_STATUS.SENT;
  } catch (err) {
    logEmailFailure(ctx, err);
    return EMAIL_STATUS.FAILED;
  }
}

async function sendNewBookingAlert({ reservation, car, company, requestId }) {
  const ctx = { kind: 'company_booking_alert', to: company.email, refId: reservation.id, requestId };

  if (!isEmailEnabled()) {
    logEmailSkipped(ctx, 'SMTP not configured');
    return EMAIL_STATUS.SKIPPED;
  }
  if (!company.email) {
    logEmailSkipped(ctx, 'company has no email');
    return EMAIL_STATUS.SKIPPED;
  }

  const start = new Date(reservation.startDate).toLocaleString();
  const end = new Date(reservation.endDate).toLocaleString();
  const refCode = reservation.id.slice(-8).toUpperCase();

  const html = `
    <div style="font-family:sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="color:#6366f1">New booking request</h2>
      <p>A new booking request has been submitted for <strong>${esc(car.brand)} ${esc(car.model)}</strong>.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px">
        <tr><td style="padding:6px 0;color:#64748b">Reference</td><td><strong style="font-family:monospace">${esc(refCode)}</strong></td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Customer</td><td>${esc(reservation.customerName)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Phone</td><td>${esc(reservation.customerPhone)}</td></tr>
        ${reservation.customerEmail ? `<tr><td style="padding:6px 0;color:#64748b">Email</td><td>${esc(reservation.customerEmail)}</td></tr>` : ''}
        <tr><td style="padding:6px 0;color:#64748b">Car</td><td>${esc(car.brand)} ${esc(car.model)} (${esc(car.plateNumber)})</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Pick-up</td><td>${esc(start)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Return</td><td>${esc(end)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b">Total</td><td><strong>&euro;${Number(reservation.totalPrice).toFixed(2)}</strong></td></tr>
        ${reservation.notes ? `<tr><td style="padding:6px 0;color:#64748b">Notes</td><td>${esc(reservation.notes)}</td></tr>` : ''}
      </table>
      <p style="color:#64748b;font-size:13px">Log in to your panel to confirm or manage this reservation.</p>
    </div>
  `;

  try {
    const transporter = createTransporter();
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@rentacar.com',
      to: company.email,
      subject: `New booking #${refCode} — ${reservation.customerName}`,
      html,
    });
    logEmailSent(ctx);
    return EMAIL_STATUS.SENT;
  } catch (err) {
    logEmailFailure(ctx, err);
    return EMAIL_STATUS.FAILED;
  }
}

async function sendPasswordResetEmail({ email, resetLink, requestId }) {
  const ctx = { kind: 'password_reset', to: email, requestId };

  if (!isEmailEnabled()) {
    logEmailSkipped(ctx, 'SMTP not configured');
    return EMAIL_STATUS.SKIPPED;
  }

  const html = `
    <div style="font-family:sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="color:#6366f1">Rivendos fjalëkalimin</h2>
      <p>Marrëm një kërkesë për të rivendosur fjalëkalimin e llogarisë tuaj në <strong>RentKS</strong>.</p>
      <p>Kliko butonin më poshtë për të vazhduar:</p>
      <p style="margin:24px 0;text-align:center">
        <a href="${esc(resetLink)}" style="background:#6366f1;color:#fff;padding:12px 24px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:600">Rivendos fjalëkalimin</a>
      </p>
      <p style="color:#64748b;font-size:13px">Ose kopjoje linkun në browser:<br><span style="font-family:monospace;word-break:break-all;color:#475569">${esc(resetLink)}</span></p>
      <p style="color:#64748b;font-size:13px;margin-top:24px">Linku skadon për <strong>30 minuta</strong>. Nëse nuk e ke kërkuar ti, mund ta injorosh këtë email — llogaria jote mbetet e sigurt.</p>
    </div>
  `;

  try {
    const transporter = createTransporter();
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@rentacar.com',
      to: email,
      subject: 'Rivendosja e fjalëkalimit — RentKS',
      html,
    });
    logEmailSent(ctx);
    return EMAIL_STATUS.SENT;
  } catch (err) {
    logEmailFailure(ctx, err);
    return EMAIL_STATUS.FAILED;
  }
}

module.exports = {
  EMAIL_STATUS,
  isEmailEnabled,
  verifyEmailConfigOnStartup,
  sendBookingConfirmation,
  sendNewBookingAlert,
  sendPasswordResetEmail,
};
