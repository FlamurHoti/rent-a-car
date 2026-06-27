/**
 * Security — password reset evicts all active sessions
 *
 * Konfirmon fix-in Critical: pas POST /reset-password, TË GJITHA refresh-token-at
 * aktive të user-it revokohen, dhe një refresh i vjetër (para reset-it) s'lëshon
 * më access-token. Pa këtë, një sulmues me refresh të vjedhur do mbante sesion
 * deri në 30 ditë PAS reset-it të password-it.
 *
 * Run:
 *   TEST_DATABASE_URL=<url> npx jest tests/security/password-reset-revoke --runInBand
 */

'use strict';

const request = require('supertest');
const crypto  = require('crypto');

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
process.env.NODE_ENV = 'test';

const app = require('../../src/app');
const { rawPrisma } = require('../../src/database');
const { setupTestCompany } = require('../helpers/setupTestCompany');

const RUN_ID    = `pwreset_${Date.now()}`;
const coEmail   = `${RUN_ID}-co@sec-test.invalid`;
const userEmail = `${RUN_ID}@sec-test.invalid`;
const OLD_PW    = 'OldStrongPass1';
const NEW_PW    = 'NewStrongPass2';

// Përputhet me authController.hashResetToken (SHA-256 hex).
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

afterAll(async () => {
  // CASCADE: Company → User → RefreshToken + PasswordResetToken.
  await rawPrisma.company.deleteMany({ where: { email: coEmail } });
  await rawPrisma.$disconnect();
}, 30_000);

describe('Security — password reset revokes all active refresh tokens', () => {
  test('reset-password revokon çdo refresh DHE refresh-i i vjetër → 401', async () => {
    // INVARIANT: reset-i i password-it është veprimi i rikuperimit pas komprometimit.
    // Çdo refresh token aktiv para reset-it duhet të vdesë — ndryshe sesioni i
    // sulmuesit mbijeton ndryshimin e kredencialit.

    const { user } = await setupTestCompany({
      companyEmail: coEmail,
      userEmail,
      userName: 'Reset Target',
      password: OLD_PW,
    });

    // 1) Login real mbi HTTP → krijon një refresh token (cookie httpOnly).
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: userEmail, password: OLD_PW });
    expect(login.status).toBe(200);
    const cookies = login.headers['set-cookie'];
    expect(cookies).toBeDefined();

    // Para reset-it: ≥1 refresh token, të gjithë aktivë.
    const before = await rawPrisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(before.length).toBeGreaterThanOrEqual(1);
    expect(before.every((t) => t.revokedAt === null)).toBe(true);

    // 2) Planto një reset-token valid (forgot-password ruan vetëm hash-in).
    const plainReset = crypto.randomBytes(32).toString('hex');
    await rawPrisma.passwordResetToken.create({
      data: {
        userId:    user.id,
        tokenHash: sha256(plainReset),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    // 3) Reset.
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: plainReset, newPassword: NEW_PW });
    expect(reset.status).toBe(200);

    // 4a) DB-state: asnjë refresh token aktiv nuk mbetet.
    const after = await rawPrisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(after.length).toBeGreaterThanOrEqual(1);
    expect(after.every((t) => t.revokedAt !== null)).toBe(true);

    // 4b) End-to-end: refresh cookie i vjetër s'lëshon më access-token (sesion i vdekur).
    const replay = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookies);
    expect(replay.status).toBe(401);
  });
});
