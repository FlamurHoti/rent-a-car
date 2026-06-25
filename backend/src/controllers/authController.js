const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('../config');
const { prisma, rawPrisma } = require('../database');
const { sendPasswordResetEmail } = require('../utils/email');
const {
  signAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
} = require('../utils/tokens');
const { maybeCleanupAsync } = require('../utils/cleanupTokens');

// ─────────────────────────────────────────────────────────────────────────────
// Refresh cookie attributes
//
// SameSite=None KËRKON Secure (RFC), që do thotë cookie NUK dërgohet mbi HTTP.
// Në dev local (http://localhost) zgjedhim SameSite=Lax + Secure=false që cookie
// të punojë në një browser pa HTTPS. Në prod (Vercel→Render mbi HTTPS) e kemi
// të detyrueshme None+Secure për shkak të domain-eve të ndryshme.
//
// Path = /api/auth → browser-i dërgon cookie VETËM te endpoint-et auth.
// /api/cars etj. nuk e shohin (minimal exposure).
// ─────────────────────────────────────────────────────────────────────────────
const REFRESH_COOKIE_NAME = 'refresh_token';
const REFRESH_COOKIE_PATH = '/api/auth';
const isProduction = config.nodeEnv === 'production';
const refreshCookieOptions = {
  httpOnly: true,
  secure:   isProduction,
  sameSite: isProduction ? 'none' : 'lax',
  path:     REFRESH_COOKIE_PATH,
  maxAge:   config.jwt.refreshExpiresDays * 86_400_000,
};

function setRefreshCookie(res, plain) {
  res.cookie(REFRESH_COOKIE_NAME, plain, refreshCookieOptions);
}

function clearRefreshCookie(res) {
  // clearCookie kërkon TË NJËJTAT atribute path/sameSite/secure që të match-ojë
  // cookie-n që do fshihet — ndryshe browser-i nuk e fshin.
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure:   refreshCookieOptions.secure,
    sameSite: refreshCookieOptions.sameSite,
    path:     refreshCookieOptions.path,
  });
}

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;          // 30 minuta
const RESET_TOKEN_BYTES  = 32;                       // 32 byte → 64 hex chars
const PASSWORD_POLICY_MSG = 'Password must contain uppercase, lowercase, and a number.';

/**
 * Aplikon password policy IDENTIK me register() — replikim i qëllimshëm
 * që forgot-password flow të mos lejojë policy më të dobët.
 * @param {string} password
 * @returns {string|null} mesazh gabimi ose null nëse OK
 */
function validatePasswordPolicy(password) {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters with uppercase, lowercase, and a number.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    return PASSWORD_POLICY_MSG;
  }
  return null;
}

function hashResetToken(plain) {
  return crypto.createHash('sha256').update(plain).digest('hex');
}

async function register(req, res) {
  // Single-admin mode: register lejohet vetëm për bootstrap-in e admin-it të parë.
  // Testet NUK e përdorin këtë endpoint — krijojnë users direkt via
  // tests/helpers/setupTestCompany.js.
  const existing = await prisma.user.count();
  if (existing > 0) {
    return res.status(403).json({
      error: 'Regjistrimi i kompanive të reja është i mbyllur. Kontaktoni administratorin.',
    });
  }

  const {
    companyName, companyEmail, companyPhone, companyAddress,
    businessNumber, subscriptionPlan, subscriptionExpiry,
    name, email, password,
  } = req.body;

  if (!name?.trim() || !email?.trim() || !password?.trim() || !companyName?.trim() || !companyEmail?.trim()) {
    return res.status(400).json({ error: 'Required fields: companyName, companyEmail, name, email, password.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters with uppercase, lowercase, and a number.' });
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    return res.status(400).json({ error: 'Password must contain uppercase, lowercase, and a number.' });
  }

  const normalEmail = email.toLowerCase().trim();
  const normalCompanyEmail = companyEmail.toLowerCase().trim();

  const existingCompany = await prisma.company.findUnique({ where: { email: normalCompanyEmail } });
  if (existingCompany) return res.status(400).json({ error: 'Company email already registered.' });

  const existingUser = await prisma.user.findFirst({ where: { email: normalEmail } });
  if (existingUser) return res.status(400).json({ error: 'This email is already registered with another company.' });

  let parsedExpiry = null;
  if (subscriptionExpiry) {
    parsedExpiry = new Date(subscriptionExpiry);
    if (isNaN(parsedExpiry.getTime())) return res.status(400).json({ error: 'Invalid subscription expiry date.' });
  }

  const hashedPassword = await bcrypt.hash(password, config.bcryptRounds);
  const company = await prisma.company.create({
    data: {
      name: companyName.trim(), email: normalCompanyEmail,
      phone: companyPhone?.trim() || null, address: companyAddress?.trim() || null,
      businessNumber: businessNumber?.trim() || null,
      subscriptionPlan: subscriptionPlan?.trim() || 'basic',
      subscriptionExpiry: parsedExpiry,
    },
  });
  const user = await prisma.user.create({
    data: { email: normalEmail, password: hashedPassword, name: name.trim(), role: 'OWNER', companyId: company.id },
    include: { company: true },
  });

  const { accessToken, refreshToken } = await issueTokenPair(user, req);
  setRefreshCookie(res, refreshToken);
  req.log.info({ event: 'auth_register', userId: user.id }, 'register success');
  // Refresh-token NUK kthehet te body — vetëm si httpOnly cookie. `token` mbahet
  // si alias backward-compat me klientët që lexojnë data.token.
  res.status(201).json({ token: accessToken, accessToken, user: safeUser(user) });
}

async function login(req, res) {
  const { email, password } = req.body;
  if (!email?.trim() || !password) return res.status(400).json({ error: 'Email and password are required.' });

  const user = await prisma.user.findFirst({
    where: { email: email.toLowerCase().trim() },
    include: { company: true },
  });
  if (!user || !user.password) {
    req.log.warn({ event: 'auth_login_failed', reason: 'no_user' }, 'login failed');
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) {
    req.log.warn({ event: 'auth_login_failed', reason: 'bad_password', userId: user.id }, 'login failed');
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const { accessToken, refreshToken } = await issueTokenPair(user, req);
  setRefreshCookie(res, refreshToken);
  req.log.info({ event: 'auth_login', userId: user.id }, 'login success');
  res.json({ token: accessToken, accessToken, user: safeUser(user) });
  // Pastrimi opportunist (fire-and-forget pas response, probabilistik 10%).
  maybeCleanupAsync(req);
}

// ─────────────────────────────────────────────────────────────────────────────
// Refresh token pair issuance
//
// Pas autentifikimit (login/register) ose pas rotacionit (refresh) krijojmë
// një palë të re. `familyId` është rrënja e zinxhirit rotation; nëse mungon
// → kjo është rrënjë e re, gjenerojmë një familyId unik.
// ─────────────────────────────────────────────────────────────────────────────
async function issueTokenPair(user, req, familyId = null) {
  const accessToken = signAccessToken(user);
  const { plain, hash } = generateRefreshToken();
  const userAgent = (req.headers['user-agent'] || '').slice(0, 500) || null;
  const ipAddress = (req.ip || req.headers['x-forwarded-for'] || '').toString().slice(0, 100) || null;

  // Single create → atomik. Për një rrënjë të re gjenerojmë një familyId unik
  // (jo literal 'pending'): një gjysmë-dështim s'mund të grumbullojë më token-a
  // të palidhur — madje ndër-përdorues — nën të njëjtën "familje", gjë që do
  // bënte reuse-detection-in të revokonte sesionet e përdoruesve të pafajshëm.
  await rawPrisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hash,
      familyId: familyId || crypto.randomUUID(),
      expiresAt: refreshTokenExpiry(),
      userAgent,
      ipAddress,
    },
  });

  return { accessToken, refreshToken: plain };
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/refresh
//
// Rotacion + reuse-detection. Pranon refresh-token plaintext, e hash-on, lookup,
// dhe kategorizon në 3 raste:
//   1. S'gjendet ose skaduar → 401 standard (mesazh log i dallueshëm).
//   2. revokedAt != null → REUSE! Tokeni u rotua më herët; tani po vjen sërish
//      → revoko gjithë familjen, log critical, kthej 401.
//   3. Aktiv → rotacion atomik: revoko vjetrin, krijo të riun me të njëjtin
//      familyId, përditëso replacedByTokenHash.
// ─────────────────────────────────────────────────────────────────────────────
async function refresh(req, res) {
  // Refresh-token VETËM nga httpOnly cookie. Body nuk pranohet — token-i s'duhet
  // të jetë i aksesueshëm nga JS-i i klientit (XSS protection).
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof refreshToken !== 'string' || !refreshToken) {
    return res.status(401).json({ error: 'Refresh token i mungon.' });
  }

  const incomingHash = hashRefreshToken(refreshToken);
  const record = await rawPrisma.refreshToken.findUnique({
    where: { tokenHash: incomingHash },
    include: { user: { include: { company: true } } },
  });

  if (!record || !record.user) {
    clearRefreshCookie(res);
    req.log.warn({ event: 'refresh_unknown_token' }, 'refresh failed: unknown token');
    return res.status(401).json({ error: 'Refresh token i pavlefshëm.' });
  }

  // Reuse detection: tokeni ekziston por është revokuar tashmë → po e përdor
  // dikush që nuk duhej. Revoko gjithë familjen për të nxjerrë sulmuesin DHE
  // viktimën nga sesionet aktive — viktima duhet të hyjë sërish me kredenciale.
  if (record.revokedAt) {
    await rawPrisma.refreshToken.updateMany({
      where: { familyId: record.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    clearRefreshCookie(res);
    req.log.error(
      {
        event: 'refresh_reuse_detected',
        severity: 'critical',
        familyId: record.familyId,
        userId: record.userId,
      },
      'refresh reuse detected — entire token family revoked'
    );
    return res.status(401).json({ error: 'Refresh token i pavlefshëm.' });
  }

  if (record.expiresAt < new Date()) {
    clearRefreshCookie(res);
    req.log.info({ event: 'refresh_expired', userId: record.userId }, 'refresh failed: expired');
    return res.status(401).json({ error: 'Refresh token i skaduar.' });
  }

  // Rotacion atomik: i vjetri revokohet + lidhet me të riun në një transaksion.
  // Nëse krijimi i të riut dështon, vjetri NUK markohet i revokuar.
  const { plain: newPlain, hash: newHash } = generateRefreshToken();
  const userAgent = (req.headers['user-agent'] || '').slice(0, 500) || null;
  const ipAddress = (req.ip || req.headers['x-forwarded-for'] || '').toString().slice(0, 100) || null;

  await rawPrisma.$transaction([
    rawPrisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date(), replacedByTokenHash: newHash },
    }),
    rawPrisma.refreshToken.create({
      data: {
        userId: record.userId,
        tokenHash: newHash,
        familyId: record.familyId,
        expiresAt: refreshTokenExpiry(),
        userAgent,
        ipAddress,
      },
    }),
  ]);

  const accessToken = signAccessToken(record.user);
  setRefreshCookie(res, newPlain);
  req.log.info(
    { event: 'refresh_rotated', userId: record.userId, familyId: record.familyId },
    'refresh rotated'
  );
  // Refresh-token i ri vetëm te cookie — body kthen vetëm access-tokenin e ri.
  res.json({ token: accessToken, accessToken });
  // Pastrimi opportunist (fire-and-forget pas response, probabilistik 10%).
  maybeCleanupAsync(req);
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/logout
//
// Idempotent: nëse token-i s'gjendet ose është tashmë i revokuar, kthen 204
// gjithsesi (ndryshe do shërbente si oracle për ekzistencën e token-it).
// ─────────────────────────────────────────────────────────────────────────────
async function logout(req, res) {
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  // Fshi cookie në çdo rast (idempotent) — që klienti të mos vazhdojë me të vjetrin.
  clearRefreshCookie(res);

  if (typeof refreshToken !== 'string' || !refreshToken) {
    return res.status(204).end();
  }

  const incomingHash = hashRefreshToken(refreshToken);
  const result = await rawPrisma.refreshToken.updateMany({
    where: { tokenHash: incomingHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  req.log.info(
    { event: 'auth_logout', revokedCount: result.count },
    result.count > 0 ? 'logout: refresh token revoked' : 'logout: token absent or already revoked'
  );
  return res.status(204).end();
}

async function me(req, res) {
  const user = req.user;
  const company = user.company
    ? { id: user.company.id, name: user.company.name, email: user.company.email, phone: user.company.phone ?? null, address: user.company.address ?? null }
    : null;
  res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role, companyId: user.companyId, company } });
}

function safeUser(user) {
  return {
    id: user.id, email: user.email, name: user.name,
    role: user.role, companyId: user.companyId,
    company: { id: user.company.id, name: user.company.name, email: user.company.email },
  };
}

/**
 * POST /api/auth/forgot-password
 *
 * Anti-enumeration: GJITHMONË kthen 200 me të njëjtin mesazh, pavarësisht
 * nëse emaili ekziston. ZERO dallim në status code, mesazh ose timing
 * (loja e bcrypt + DB lookup janë të vogla; akoma më e fortë kërkon
 * timing-safe dummy work — refuzuar tani sepse rate-limit-i 3/15min e bën
 * brute force enumeration jo-praktike).
 *
 * Pas reset-it (shih resetPassword): TË GJITHA refresh-token-at aktive të user-it
 * revokohen, pra sesionet long-lived vdesin menjëherë. Ekspozim i mbetur = vetëm
 * access-token-i stateless aktual (≤ config.jwt.accessExpiresIn, default 15m).
 */
async function forgotPassword(req, res) {
  const { email } = req.body;
  const normalEmail = email.toLowerCase().trim();

  const genericResponse = {
    message: 'Nëse ky email ekziston në sistem, do të merrni një link për rivendosjen e fjalëkalimit.',
  };

  // findFirst sepse schema lejon @@unique([companyId, email]) — runtime
  // register-i e bllokon dyfishimin global, pra 1 email = 1 user de-facto.
  const user = await prisma.user.findFirst({ where: { email: normalEmail } });
  if (!user) {
    req.log.warn(
      { event: 'forgot_password_unknown_email', email: normalEmail },
      'forgot-password: no user for email (generic response sent)'
    );
    return res.json(genericResponse);
  }

  // Invalido token-at e mëparshëm të papërdorur (1 token aktiv per user).
  await prisma.passwordResetToken.deleteMany({
    where: { userId: user.id, usedAt: null },
  });

  // Token i ri high-entropy; vetëm hash-i shkon në DB, plain shkon në email.
  const plainToken = crypto.randomBytes(RESET_TOKEN_BYTES).toString('hex');
  const tokenHash  = hashResetToken(plainToken);
  const expiresAt  = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash, expiresAt },
  });

  const resetLink = `${config.frontendUrl}/reset-password?token=${plainToken}`;

  // FIRE-AND-FORGET (qëllimisht). Mos await-o dërgimin — që koha e përgjigjes
  // të jetë e njëjtë në TË DY rastet (user ekziston / s'ekziston).
  // Pa fire-and-forget: SMTP timeout (sekonda) do prodhonte timing side-channel
  // që do lejonte enumeration të email-eve pavarësisht mesazhit gjenerik.
  //
  // Kalojmë requestId nga req.id që logjet e email-it (që ekzekutohen pas
  // response) të bashkëngjasin me kërkesën origjinale në structured logs.
  const requestId = req.id;
  sendPasswordResetEmail({ email: user.email, resetLink, requestId }).then(emailStatus => {
    if (emailStatus !== 'SENT') {
      req.log.error(
        {
          event: 'password_reset_email_undelivered',
          severity: 'critical',
          userId: user.id,
          email: normalEmail,
          status: emailStatus,
        },
        'password reset email NOT delivered'
      );
    }
  });
  // Asnjë .catch() këtu sepse sendPasswordResetEmail S'THROWS më — kthen status.

  return res.json(genericResponse);
}

/**
 * POST /api/auth/reset-password
 *
 * Çdo dështim (token mungon / i skaduar / i përdorur) → mesazh GJENERIK i njëjtë.
 * Mos zbulo se cila prej tre rasteve është (anti-enumeration mbi vlefshmërinë e tokenit).
 */
async function resetPassword(req, res) {
  const { token, newPassword } = req.body;

  const policyErr = validatePasswordPolicy(newPassword);
  if (policyErr) return res.status(400).json({ error: policyErr });

  const tokenHash = hashResetToken(token);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });

  const genericFailure = { error: 'Linku është i pavlefshëm ose ka skaduar.' };
  if (!record)                         return res.status(400).json(genericFailure);
  if (record.usedAt)                   return res.status(400).json(genericFailure);
  if (record.expiresAt < new Date())   return res.status(400).json(genericFailure);

  const hashedPassword = await bcrypt.hash(newPassword, config.bcryptRounds);

  // Atomic: (1) ndrysho password, (2) markoje reset-tokenin si të përdorur,
  // (3) REVOKO të gjitha refresh-token-at aktive të user-it. Reset-i është veprimi
  // i rikuperimit pas komprometimit → çdo sesion long-lived ekzistues duhet të
  // vdesë menjëherë. Të treja në një tx: ose të gjitha, ose asnjëra (s'lëmë password
  // të ndryshuar me sesione të vjetra ende aktive).
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data:  { password: hashedPassword },
    }),
    prisma.passwordResetToken.update({
      where: { id: record.id },
      data:  { usedAt: new Date() },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data:  { revokedAt: new Date() },
    }),
  ]);

  // Ekspozim i mbetur = vetëm access-token-i stateless aktual (≤ accessExpiresIn,
  // default 15m), që skadon vetvetiu — trade-off i pranuar i JWT stateless.
  return res.json({ message: 'Fjalëkalimi u rivendos me sukses.' });
}

module.exports = { register, login, refresh, logout, me, forgotPassword, resetPassword };
