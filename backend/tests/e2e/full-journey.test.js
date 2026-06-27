/**
 * E2E Full Journey
 *
 * Ndjek të njëjtin agent supertest nëpër 4 journey të lidhura:
 *   1. Onboarding + password recovery (register → me → forgot → reset → login)
 *   2. Fleet + admin booking (car → reservation → update → overlap → payment)
 *   3. Public marketplace (companies list → public booking → tenant spoof check)
 *   4. Cross-tenant isolation regresion (kompani 2 s'sheh kompani 1)
 *
 * Pattern të riperdorur nga tenant-isolation.test.js:
 *   - RUN_ID prefiks unik për runs paralele
 *   - afterAll: company.deleteMany cascades → users, cars, reservations,
 *     payments, activity logs, password reset tokens (FK CASCADE)
 *
 * Run:
 *   npm run test:e2e
 *   TEST_DATABASE_URL=<url> npm run test:e2e   # opsional, override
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

// ── Unique-per-run identifiers ────────────────────────────────────────────────
const RUN_ID    = `e2e_${Date.now()}`;
const PW_INITIAL = 'InitialPass1';
const PW_RESET   = 'NewSecurePass2';

const owner1Email = `${RUN_ID}_owner1@e2e-test.invalid`;
const owner2Email = `${RUN_ID}_owner2@e2e-test.invalid`;
const co1Email    = `${RUN_ID}_co1@e2e-test.invalid`;
const co2Email    = `${RUN_ID}_co2@e2e-test.invalid`;

// Shared mutable state across the journey (ordered tests).
const ctx = {};

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

function isoDate(daysFromNow) {
  return new Date(Date.now() + daysFromNow * 86_400_000).toISOString().split('T')[0];
}

// ── Teardown ──────────────────────────────────────────────────────────────────
afterAll(async () => {
  // CASCADE: Company → User → PasswordResetToken; Company → Car → Reservation
  // → Payment; Company → ActivityLog.
  await rawPrisma.company.deleteMany({
    where: { email: { in: [co1Email, co2Email] } },
  });
  await rawPrisma.$disconnect();
}, 30_000);

// ═════════════════════════════════════════════════════════════════════════════
// Journey 1 — Owner onboarding & password recovery
// ═════════════════════════════════════════════════════════════════════════════
describe('Journey 1 — Owner onboarding & password recovery', () => {
  test('1. Onboarding fixture: company + owner mbjellur, token i nënshkruar', async () => {
    // /register është 403 në çdo mjedis pas bootstrap-it (single-admin mode);
    // testet mbjellin direkt me Prisma — shih tests/helpers/setupTestCompany.js.
    const fx = await setupTestCompany({
      companyName:  `${RUN_ID} Acme Rentals`,
      companyEmail: co1Email,
      userName:     'Owner One',
      userEmail:    owner1Email,
      password:     PW_INITIAL,
    });
    expect(fx.token).toEqual(expect.any(String));
    expect(fx.user.email).toBe(owner1Email);
    expect(fx.user.role).toBe('OWNER');
    ctx.token     = fx.token;
    ctx.userId    = fx.user.id;
    ctx.companyId = fx.company.id;
    expect(ctx.companyId).toEqual(expect.any(String));
  });

  test('2. GET /me with token → 200, returns same user', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set(authHeader(ctx.token));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(owner1Email);
    expect(res.body.user.role).toBe('OWNER');
    expect(res.body.user.company.id).toBe(ctx.companyId);
  });

  test('3. POST /forgot-password → 200, creates token row in DB', async () => {
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: owner1Email });
    expect(res.status).toBe(200);

    const tok = await rawPrisma.passwordResetToken.findFirst({
      where:   { userId: ctx.userId, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(tok).toBeTruthy();
    expect(tok.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  test('4. POST /reset-password with valid token → 200 (test plants own token)', async () => {
    // Forgot-password ruan VETËM hash; plain shkon nëpër email. Për E2E
    // plantojmë një token me hash që e kontrollojmë → përdorim plain version
    // në reset-password. Kjo ekzekuton TË NJËJTIN code path si reset real.
    const plainToken = crypto.randomBytes(32).toString('hex');
    const tokenHash  = crypto.createHash('sha256').update(plainToken).digest('hex');

    await rawPrisma.passwordResetToken.deleteMany({
      where: { userId: ctx.userId, usedAt: null },
    });
    await rawPrisma.passwordResetToken.create({
      data: {
        userId:    ctx.userId,
        tokenHash,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: plainToken, newPassword: PW_RESET });
    expect(res.status).toBe(200);
  });

  test('5. Login with NEW password → 200 (reset worked end-to-end)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: owner1Email, password: PW_RESET });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    ctx.token = res.body.token; // refresh session
  });

  test('6. Login with OLD password → 401 (old credentials invalidated)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: owner1Email, password: PW_INITIAL });
    expect(res.status).toBe(401);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Journey 2 — Fleet & admin booking
// ═════════════════════════════════════════════════════════════════════════════
describe('Journey 2 — Fleet & admin booking', () => {
  test('7. POST /cars → 201', async () => {
    const res = await request(app)
      .post('/api/cars')
      .set(authHeader(ctx.token))
      .send({
        brand: 'Honda', model: 'Civic', year: 2023,
        plateNumber:  `${RUN_ID.slice(-6)}-E2`,
        fuelType:     'PETROL',
        transmission: 'AUTOMATIC',
        pricePerDay:  40,
      });
    expect(res.status).toBe(201);
    ctx.carId = res.body.id;
  });

  test('8. POST /reservations (admin) → 201, totalPrice correct', async () => {
    const start = isoDate(2);
    const end   = isoDate(5); // 3 days × 40 = 120
    const res = await request(app)
      .post('/api/reservations')
      .set(authHeader(ctx.token))
      .send({
        carId:         ctx.carId,
        customerName:  'Test Customer',
        customerPhone: '044123456',
        startDate: start, endDate: end,
      });
    expect(res.status).toBe(201);
    expect(Number(res.body.totalPrice)).toBe(120);
    ctx.reservationId = res.body.id;
  });

  test('9. PATCH /reservations/:id (move dates) → 200', async () => {
    const res = await request(app)
      .patch(`/api/reservations/${ctx.reservationId}`)
      .set(authHeader(ctx.token))
      .send({ startDate: isoDate(10), endDate: isoDate(14) });
    expect(res.status).toBe(200);
  });

  test('10. POST /reservations with overlapping dates → 409', async () => {
    // Existing reservation now at days 10–14. Overlap window 12–16.
    const res = await request(app)
      .post('/api/reservations')
      .set(authHeader(ctx.token))
      .send({
        carId:         ctx.carId,
        customerName:  'Conflict Customer',
        customerPhone: '044999000',
        startDate: isoDate(12), endDate: isoDate(16),
      });
    expect(res.status).toBe(409);
  });

  test('11. POST /payments (OWNER) → 201', async () => {
    const res = await request(app)
      .post('/api/payments')
      .set(authHeader(ctx.token))
      .send({ reservationId: ctx.reservationId, amount: 50, method: 'CASH' });
    expect(res.status).toBe(201);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Journey 3 — Public marketplace booking
// ═════════════════════════════════════════════════════════════════════════════
describe('Journey 3 — Public marketplace booking', () => {
  test('12. GET /public/companies → company appears in listing', async () => {
    const res = await request(app).get('/api/public/companies');
    expect(res.status).toBe(200);
    const ids = res.body.map(c => c.id);
    expect(ids).toContain(ctx.companyId);
  });

  test('13. POST /public/reservations → 201 with emailStatus + companyId from car', async () => {
    const res = await request(app)
      .post('/api/public/reservations')
      .send({
        companyId:     ctx.companyId,
        carId:         ctx.carId,
        customerName:  'Public Customer',
        customerPhone: '044555666',
        customerEmail: 'pub@example.invalid',
        startDate: isoDate(20), endDate: isoDate(22),
      });
    expect(res.status).toBe(201);
    // SMTP empty në .env → emailStatus duhet të jetë SKIPPED. Lejon SENT/FAILED
    // nëse SMTP është konfiguruar në env-in lokal.
    expect(['SENT', 'SKIPPED', 'FAILED']).toContain(res.body.emailStatus);
    expect(res.body.companyId).toBe(ctx.companyId);
  });

  test('14. POST /public/reservations with FORGED companyId → ignored (uses car.companyId)', async () => {
    // Tenant-spoof attempt: body.companyId fals; controller derivon
    // companyId nga FOR UPDATE lock-i i car-it.
    const FAKE = 'cspoofedfakecompanyid000000';
    const res = await request(app)
      .post('/api/public/reservations')
      .send({
        companyId:     FAKE,           // ← spoof
        carId:         ctx.carId,
        customerName:  'Spoof Customer',
        customerPhone: '044777888',
        startDate: isoDate(25), endDate: isoDate(27),
      });
    expect(res.status).toBe(201);
    expect(res.body.companyId).toBe(ctx.companyId); // real, jo FAKE
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Journey 4 — Cross-tenant isolation regression
// ═════════════════════════════════════════════════════════════════════════════
describe('Journey 4 — Cross-tenant isolation', () => {
  test('15. Cross-tenant fixture: Company 2 e veçantë me token e vet', async () => {
    const fx = await setupTestCompany({
      companyName:  `${RUN_ID} Bravo Rentals`,
      companyEmail: co2Email,
      userName:     'Owner Two',
      userEmail:    owner2Email,
      password:     PW_INITIAL,
    });
    ctx.token2     = fx.token;
    ctx.company2Id = fx.company.id;
    expect(ctx.company2Id).not.toBe(ctx.companyId);
  });

  test('16. Company 2 GET /cars → does NOT see Company 1 cars', async () => {
    const res = await request(app)
      .get('/api/cars')
      .set(authHeader(ctx.token2));
    expect(res.status).toBe(200);
    const ids = res.body.map(c => c.id);
    expect(ids).not.toContain(ctx.carId);
    expect(ids.length).toBe(0); // Company 2 ka 0 makina të vetat
  });
});
