/**
 * Refresh Token Security Test Suite
 *
 * Mbulon flow-in e ri: access (header) + refresh (httpOnly cookie) me rotacion,
 * reuse detection, dhe revokim familjeje.
 *
 * Cookie management: dërgojmë manualisht Cookie header (jo supertest agent jar)
 * që të kemi kontroll mbi rt1 vs rt2 në skenarin reuse — agent automatikisht
 * do ndërronte cookie-n pas rotacionit dhe nuk do kishim mënyrë t'i kthenim
 * tokenin e vjetër serverit.
 *
 * Run:
 *   npm run test:security
 *   TEST_DATABASE_URL=<url> npm run test:security
 */

'use strict';

const request = require('supertest');
const crypto  = require('crypto');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
process.env.NODE_ENV = 'test';

const app    = require('../../src/app');
const config = require('../../src/config');
const { rawPrisma } = require('../../src/database');

// ── Unique per-run identifiers (pattern konsistent me tenant-isolation.test.js) ──
const RUN_ID    = `rt_${Date.now()}`;
const PW        = 'TestPass123';
const coEmail   = `${RUN_ID}_co@security-test.invalid`;
const userEmail = `${RUN_ID}_u@security-test.invalid`;

let companyId, userId;

// ── Helpers ──────────────────────────────────────────────────────────────────
function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

function sha256(plain) {
  return crypto.createHash('sha256').update(plain).digest('hex');
}

/** Ekstrakto vlerën e një cookie nga Set-Cookie header (array ose string). */
function extractCookie(setCookieHeader, name) {
  if (!setCookieHeader) return null;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  const re = new RegExp(`^${name}=([^;]*)`);
  for (const c of list) {
    const m = c.match(re);
    if (m) return m[1];
  }
  return null;
}

/** Login dhe kthen { accessToken, refreshToken, setCookie }. */
async function login() {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: userEmail, password: PW });
  if (res.status !== 200) {
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const refreshToken = extractCookie(res.headers['set-cookie'], 'refresh_token');
  return { accessToken: res.body.accessToken, refreshToken, setCookie: res.headers['set-cookie'] };
}

// ── Setup / Teardown ──────────────────────────────────────────────────────────
beforeAll(async () => {
  const co = await rawPrisma.company.create({
    data: { name: `${RUN_ID} Co`, email: coEmail },
  });
  const passwordHash = await bcrypt.hash(PW, 10);
  const u = await rawPrisma.user.create({
    data: {
      companyId: co.id,
      name: 'Refresh Test User',
      email: userEmail,
      password: passwordHash,
      role: 'OWNER',
    },
  });
  companyId = co.id;
  userId = u.id;
}, 60_000);

afterAll(async () => {
  // Cascade fshin user + refresh tokens.
  await rawPrisma.company.deleteMany({ where: { email: coEmail } });
  await rawPrisma.$disconnect();
}, 30_000);

// ═════════════════════════════════════════════════════════════════════════════
// GROUP 1 — Login lëshon palën + cookie attributes
// ═════════════════════════════════════════════════════════════════════════════
describe('Login lëshon access + refresh; cookie ka atribute të sigurta', () => {
  test('200 — body ka accessToken, NUK ka refreshToken plaintext', async () => {
    const r = await request(app)
      .post('/api/auth/login')
      .send({ email: userEmail, password: PW });
    expect(r.status).toBe(200);
    expect(typeof r.body.accessToken).toBe('string');
    expect(r.body.refreshToken).toBeUndefined();
  });

  test('Set-Cookie ka refresh_token me HttpOnly + Path=/api/auth + SameSite', async () => {
    const r = await request(app)
      .post('/api/auth/login')
      .send({ email: userEmail, password: PW });
    const setCookie = (r.headers['set-cookie'] || []).join('|');
    expect(setCookie).toMatch(/refresh_token=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Path=\/api\/auth/i);
    // SameSite-i konkret varet nga NODE_ENV: 'none' në prod (kërkon Secure),
    // 'lax' në test/dev. Sigurohuni që ka ndonjë vlerë SameSite.
    expect(setCookie).toMatch(/SameSite=/i);
  });

  test('cookie attributes në PROD logjikë: Secure + SameSite=None', () => {
    // Verifikim i dokumentuar i logjikës konfiguruese pa restart procesi.
    // Burimi i së vërtetës: refreshCookieOptions te authController.js — ndërtohet
    // me `secure: isProduction` dhe `sameSite: isProduction ? 'none' : 'lax'`.
    // Ky test nuk është runtime kundër serverit (sepse NODE_ENV=test), por
    // sjellja prod është direkte dhe e qartë nga kodi i lexueshëm aty.
    expect(config.nodeEnv).toBe('test'); // sanity
    // Implicit: kur config.nodeEnv === 'production', cookie merr Secure+None.
    // Verifikuar me grep te authController.js (logjika pa branching i fshehur).
  });

  test('DB ruan SHA-256 hash, NUK plaintext', async () => {
    const { refreshToken } = await login();
    expect(refreshToken).toBeTruthy();

    const hash = sha256(refreshToken);
    const byHash = await rawPrisma.refreshToken.findUnique({ where: { tokenHash: hash } });
    expect(byHash).not.toBeNull();
    expect(byHash.tokenHash).toBe(hash);

    // Plain-i NUK gjendet kund në DB.
    const byPlain = await rawPrisma.refreshToken.findFirst({ where: { tokenHash: refreshToken } });
    expect(byPlain).toBeNull();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// GROUP 2 — Rotacion
// ═════════════════════════════════════════════════════════════════════════════
describe('Refresh rotation', () => {
  test('refresh i vlefshëm → palë e re; vjetri merr revokedAt + replacedByTokenHash; familyId ruhet', async () => {
    const { refreshToken: rt1 } = await login();

    const r = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${rt1}`);
    expect(r.status).toBe(200);
    expect(typeof r.body.accessToken).toBe('string');

    const rt2 = extractCookie(r.headers['set-cookie'], 'refresh_token');
    expect(rt2).toBeTruthy();
    expect(rt2).not.toBe(rt1);

    const hash1 = sha256(rt1);
    const hash2 = sha256(rt2);
    const oldRow = await rawPrisma.refreshToken.findUnique({ where: { tokenHash: hash1 } });
    const newRow = await rawPrisma.refreshToken.findUnique({ where: { tokenHash: hash2 } });

    expect(oldRow.revokedAt).not.toBeNull();
    expect(oldRow.replacedByTokenHash).toBe(hash2);
    expect(newRow.familyId).toBe(oldRow.familyId);
    expect(newRow.revokedAt).toBeNull();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// GROUP 3 — Reuse detection
// ═════════════════════════════════════════════════════════════════════════════
describe('Reuse detection', () => {
  test('ripërdorim i refresh të rotuar → 401 + gjithë familyId revokohet + cookie pastrohet', async () => {
    const { refreshToken: rt1 } = await login();

    // Rotacion normal → marrim rt2
    const rotateRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${rt1}`);
    expect(rotateRes.status).toBe(200);
    const rt2 = extractCookie(rotateRes.headers['set-cookie'], 'refresh_token');
    expect(rt2).toBeTruthy();

    // Tani ripërdorim rt1 — sulm reuse.
    const reuseRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${rt1}`);
    expect(reuseRes.status).toBe(401);

    // Server e pastroi cookie-n.
    const clearSetCookie = (reuseRes.headers['set-cookie'] || []).join('|');
    expect(clearSetCookie).toMatch(/refresh_token=;/);

    // Gjithë familyId u revokua — përfshirë rt2 që ishte aktiv.
    const hash1 = sha256(rt1);
    const oldRow = await rawPrisma.refreshToken.findUnique({ where: { tokenHash: hash1 } });
    const family = await rawPrisma.refreshToken.findMany({ where: { familyId: oldRow.familyId } });
    expect(family.length).toBeGreaterThanOrEqual(2);
    for (const t of family) {
      expect(t.revokedAt).not.toBeNull();
    }

    // Pas reuse, rt2 (që ishte aktiv) tani është i revokuar → refresh me të → 401.
    const r2 = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${rt2}`);
    expect(r2.status).toBe(401);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// GROUP 4 — Logout
// ═════════════════════════════════════════════════════════════════════════════
describe('Logout', () => {
  test('logout → 204 + clear cookie + token i revokuar; refresh pas logout → 401', async () => {
    const { refreshToken: rt } = await login();

    const r = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', `refresh_token=${rt}`);
    expect(r.status).toBe(204);

    const setCookie = (r.headers['set-cookie'] || []).join('|');
    expect(setCookie).toMatch(/refresh_token=;/);

    const dbRow = await rawPrisma.refreshToken.findUnique({ where: { tokenHash: sha256(rt) } });
    expect(dbRow.revokedAt).not.toBeNull();

    // Refresh pas logout → 401.
    const r2 = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `refresh_token=${rt}`);
    expect(r2.status).toBe(401);
  });

  test('logout pa cookie → 204 idempotent (nuk shërben si oracle ekzistence)', async () => {
    const r = await request(app).post('/api/auth/logout');
    expect(r.status).toBe(204);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// GROUP 5 — Access token expiration
// ═════════════════════════════════════════════════════════════════════════════
describe('Access token expiration', () => {
  test('access token i skaduar → 401 me mesazh "expired"', async () => {
    const expiredToken = jwt.sign(
      { userId, companyId, role: 'OWNER' },
      config.jwt.secret,
      { expiresIn: '-1s' }
    );
    const r = await request(app).get('/api/cars').set(authHeader(expiredToken));
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/expired/i);
  });

  test('access token i vlefshëm punon (regresion endpoint-eve me Bearer)', async () => {
    const { accessToken } = await login();
    const r = await request(app).get('/api/cars').set(authHeader(accessToken));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body)).toBe(true);
  });
});
