'use strict';

require('dotenv').config();

// ─────────────────────────────────────────────────────────────────────────────
// Env validation fail-fast.
//
// Qëllimi: nëse mungon një var KRITIKE, dështo HERE me mesazh të qartë —
// jo me ERR_CONNECTION_REFUSED, jo me "PrismaClientInitializationError" 30s
// më vonë, jo me CORS bllokues misterioz në browser.
//
// Përdorim console.* (jo pino logger) sepse ky modul ngarkohet PARA logger-it
// në bootstrap chain. Import i logger-it këtu do krijonte cycle (logger ka
// require('../config')).
// ─────────────────────────────────────────────────────────────────────────────

const isProduction = process.env.NODE_ENV === 'production';

const errors = [];
const warnings = [];

function trimEnv(name) {
  const v = process.env[name];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

// ── KRITIKE: pa to server NUK punon në asnjë mjedis ──────────────────────────

const DATABASE_URL = trimEnv('DATABASE_URL');
if (!DATABASE_URL) {
  errors.push(
    'DATABASE_URL mungon — shtoje te backend/.env. ' +
    'Format: postgresql://user:password@host/db?sslmode=require (shih .env.example).'
  );
}

const JWT_SECRET_RAW = trimEnv('JWT_SECRET');
if (!JWT_SECRET_RAW) {
  if (isProduction) {
    errors.push('JWT_SECRET mungon — shtoje te backend/.env (string random min 32 chars).');
  } else {
    warnings.push('JWT_SECRET mungon — duke përdorur fallback insecure (vetëm dev — MOS e përdor në prod).');
  }
} else if (JWT_SECRET_RAW.length < 32) {
  if (isProduction) {
    errors.push(
      `JWT_SECRET shumë i shkurtër (${JWT_SECRET_RAW.length} chars) — ` +
      'kërkohet min 32 chars në prod. Gjenero me: openssl rand -hex 32.'
    );
  } else {
    warnings.push(
      `JWT_SECRET shumë i shkurtër (${JWT_SECRET_RAW.length} chars) — ` +
      'min 32 chars do kërkohet në prod.'
    );
  }
}

// ── JWT_ACCESS_EXPIRES_IN — format ms-library (p.sh. "15m", "1h") ose sekonda ─
// Dallim "i munguar" (OK, default) vs "i pranishëm por invalid" (error). Vlera
// invalid kalon silent te jsonwebtoken vetëm për të dështuar runtime me TokenSign
// error të paqartë — më mirë fail-fast në bootstrap me mesazh aksionues.
// Format i pranuar: numër pozitiv (sekonda) ose numër+njësi (ms|s|m|h|d|w|y).

const accessExpiresPattern = /^[1-9]\d*(ms|s|m|h|d|w|y)?$/i;
const JWT_ACCESS_EXPIRES_IN_RAW = trimEnv('JWT_ACCESS_EXPIRES_IN');
let JWT_ACCESS_EXPIRES_IN = '15m'; // default i sigurt
if (JWT_ACCESS_EXPIRES_IN_RAW) {
  if (!accessExpiresPattern.test(JWT_ACCESS_EXPIRES_IN_RAW)) {
    errors.push(
      `JWT_ACCESS_EXPIRES_IN="${JWT_ACCESS_EXPIRES_IN_RAW}" nuk është format i vlefshëm. ` +
      'Format i pritur: numër + njësi pa hapësirë (p.sh. "15m", "1h", "7d") ' +
      'ose sekonda të pastra (p.sh. "900"). 0 dhe negativë nuk pranohen.'
    );
  } else {
    JWT_ACCESS_EXPIRES_IN = JWT_ACCESS_EXPIRES_IN_RAW;
  }
}

// ── JWT_REFRESH_EXPIRES_DAYS — integer pozitiv (ditë) ────────────────────────
// Sjellja e vjetër `Number(...) || 30` pranonte silent: NaN→30 (jo-numerik bie te
// default i fshehur), 0→30 (zero bie te default), -5→-5 (negativi kalon krejt!).
// Kjo deviion nga pattern-i fail-fast aktiv i moduli. Validim eksplicit:
// Number.isInteger(n) && n > 0.

const JWT_REFRESH_EXPIRES_DAYS_RAW = trimEnv('JWT_REFRESH_EXPIRES_DAYS');
let JWT_REFRESH_EXPIRES_DAYS = 30; // default i sigurt
if (JWT_REFRESH_EXPIRES_DAYS_RAW) {
  const n = Number(JWT_REFRESH_EXPIRES_DAYS_RAW);
  if (!Number.isInteger(n) || n <= 0) {
    errors.push(
      `JWT_REFRESH_EXPIRES_DAYS="${JWT_REFRESH_EXPIRES_DAYS_RAW}" nuk është integer pozitiv. ` +
      'Format i pritur: numër i plotë > 0 (p.sh. 30 për 30 ditë). ' +
      'Vlerat 0, negative, decimale, ose jo-numerike refuzohen.'
    );
  } else {
    JWT_REFRESH_EXPIRES_DAYS = n;
  }
}

// ── KRITIKE NË PROD: emaili i admin-it të vetëm (single-admin mode) ─────────
// Dokumenton EXPLICIT cili user është admin. Normalizojmë trim + toLowerCase që
// krahasimet e ardhshme (login/register guards, scripts bootstrap) të jenë
// konsistente pa varësi nga si u shtyp në .env.

const adminEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_EMAIL_RAW = trimEnv('ADMIN_EMAIL');
let ADMIN_EMAIL = null;
if (!ADMIN_EMAIL_RAW) {
  if (isProduction) {
    errors.push(
      'ADMIN_EMAIL mungon — shtoje te backend/.env. ' +
      'Politika single-admin kërkon emailin e admin-it të vetëm (p.sh. owner@kompania.com).'
    );
  } else {
    warnings.push(
      'ADMIN_EMAIL mungon — dokumentohet kush është admini i sistemit. Shtoje te .env.'
    );
  }
} else {
  const normalized = ADMIN_EMAIL_RAW.toLowerCase();
  if (!adminEmailPattern.test(normalized)) {
    // Format invalid = miskonfigurim aktiv, jo mungesë → error në çdo mjedis.
    errors.push(
      `ADMIN_EMAIL="${ADMIN_EMAIL_RAW}" nuk është email i vlefshëm. ` +
      'Format i pritur: user@domain.tld.'
    );
  } else {
    ADMIN_EMAIL = normalized;
  }
}

// ── KRITIKE NË PROD: pa FRONTEND_URL, CORS bllokon çdo kërkesë nga Vercel ────

const FRONTEND_URL_RAW = trimEnv('FRONTEND_URL');
if (!FRONTEND_URL_RAW) {
  if (isProduction) {
    errors.push(
      'FRONTEND_URL mungon — shtoje URL e frontendut në Vercel (https://your-app.vercel.app). ' +
      'Pa të, CORS bllokon kërkesat e frontend-it.'
    );
  }
  // në dev → fallback http://localhost:3000 (heshtur, është workflow normal)
}

// ── KRITIKE NË PROD: lista e origin-ave të lejuar për CORS me credentials ────
// Cross-origin cookies KËRKOJNË origin allowlist eksplicit (jo "*"). Format në
// env: presje-i ndarë. Default merr FRONTEND_URL si origin të vetëm — që setup-i
// ekzistues ende të punojë pa konfigurim shtesë.

const CORS_ORIGINS_RAW = trimEnv('CORS_ORIGINS');
let CORS_ORIGINS = [];
if (CORS_ORIGINS_RAW) {
  CORS_ORIGINS = CORS_ORIGINS_RAW.split(',').map((s) => s.trim()).filter(Boolean);
} else if (FRONTEND_URL_RAW) {
  CORS_ORIGINS = [FRONTEND_URL_RAW];
} else if (!isProduction) {
  CORS_ORIGINS = ['http://localhost:3000'];
}
if (CORS_ORIGINS.length === 0 && isProduction) {
  errors.push(
    'CORS_ORIGINS mungon — vendos listën e origin-ave të lejuar (presje-i ndarë). ' +
    'Pa të, frontend-i s\'mund të bëjë kërkesa me credentials.'
  );
}

// ── OPSIONALE: vetëm informim, jo bllokim ───────────────────────────────────

if (!trimEnv('DIRECT_URL')) {
  // DIRECT_URL përdoret VETËM nga `prisma migrate` (jo nga runtime). Server-i
  // funksionon mirë pa të; por nëse përdoruesi tenton migrate më vonë, do dështojë.
  warnings.push(
    'DIRECT_URL mungon — i nevojshëm VETËM për `prisma migrate` (jo runtime). ' +
    'Shtoje kur të bësh deploy migracione (shih README → Deployment).'
  );
}

// PORT validim numerik (parseInt i kthen NaN te 5000 fallback poshtë).
const portRaw = trimEnv('PORT');
if (portRaw && !/^\d+$/.test(portRaw)) {
  errors.push(`PORT="${portRaw}" nuk është numër i vlefshëm.`);
}

// ── BCRYPT_ROUNDS — default 10 (cost factor i mjaftueshëm 2026). Test-suite-t
// vendosin BCRYPT_ROUNDS=4 për shpejtësi (rounds në test nuk mbrojnë asgjë).
// Prod < 10 është dobësi sigurie → fail-fast që një BCRYPT_ROUNDS=4 aksidental
// nga sync env staging→prod të mos kalojë heshtur.

const BCRYPT_ROUNDS_RAW = trimEnv('BCRYPT_ROUNDS');
let BCRYPT_ROUNDS = 10; // default i sigurt
if (BCRYPT_ROUNDS_RAW) {
  const n = Number(BCRYPT_ROUNDS_RAW);
  if (!Number.isInteger(n) || n < 4 || n > 15) {
    errors.push(
      `BCRYPT_ROUNDS="${BCRYPT_ROUNDS_RAW}" jashtë intervalit. ` +
      'Format i pritur: integer 4-15 (4 për test, ≥10 për prod).'
    );
  } else if (isProduction && n < 10) {
    errors.push(
      `BCRYPT_ROUNDS=${n} shumë i ulët për prod (min 10). ` +
      'Rounds të ulëta dobësojnë hash-et kundër brute-force.'
    );
  } else {
    BCRYPT_ROUNDS = n;
  }
}

// ── Fail-fast OR warn-and-continue ──────────────────────────────────────────

if (errors.length > 0) {
  console.error('\n[config] Server NUK mund të niset — gabime në env:');
  for (let i = 0; i < errors.length; i++) {
    console.error(`  ${i + 1}. ${errors[i]}`);
  }
  console.error('\nReferenca: backend/.env.example\n');
  process.exit(1);
}

for (const w of warnings) {
  console.warn(`[config] ⚠  ${w}`);
}

module.exports = {
  port: portRaw ? parseInt(portRaw, 10) : 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: DATABASE_URL,
  jwt: {
    secret: JWT_SECRET_RAW || 'dev-only-insecure-fallback-secret-32ch',
    // Access token i shkurtër: çdo kërkesë e mbrojtur përdor këtë. Vlera e lartë
    // do thotë që revokimi nuk është efektiv (JWT stateless s'mund të revokohet).
    accessExpiresIn:  JWT_ACCESS_EXPIRES_IN,
    // Refresh token jeta në ditë. Ruajtur i hash-uar në DB, mund të revokohet
    // me efekt të menjëhershëm përmes RefreshToken.revokedAt.
    refreshExpiresDays: JWT_REFRESH_EXPIRES_DAYS,
  },
  frontendUrl: FRONTEND_URL_RAW || 'http://localhost:3000',
  corsOrigins: CORS_ORIGINS,
  // adminEmail: i normalizuar (lowercase, trimmed) ose null nëse s'është vendosur
  // në dev. Konsumatorët duhet ta trajtojnë mundësinë e null në dev.
  adminEmail: ADMIN_EMAIL,
  bcryptRounds: BCRYPT_ROUNDS,
};
