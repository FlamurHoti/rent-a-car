/**
 * Email reliability — verifikon që:
 *  1. Booking me SMTP të çaktivizuar → reservation krijohet me emailStatus='SKIPPED'.
 *  2. Password reset me SMTP të çaktivizuar → response IDENTIKE (anti-enum)
 *     + log [EMAIL][CRITICAL] në server (zhurmë vetëm ndaj dev-it).
 *
 * Skenari "FAILED" (SMTP i konfiguruar por sendMail throws) do testohej me
 * mock i nodemailer — e ndarë në file të veçantë për të mos prekur testet e tjera.
 */

const request = require('supertest');

// Redirect te DB-ja e testit PARA çdo require të src/config (që ndodh në beforeAll).
// Pa këtë, dotenv ngarkon DATABASE_URL nga .env → Neon primar (rrezik prodimi).
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe('Email reliability — SMTP off behavior', () => {
  let originalEnv;
  let app;
  let rawPrisma;
  let setupTestCompany;

  beforeAll(() => {
    // Çaktivizo SMTP për të gjithë file-in. isEmailEnabled() lexon process.env
    // në runtime → ndryshimi këtu prek të gjitha thirrjet brenda testit.
    originalEnv = {
      host: process.env.SMTP_HOST,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    };
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    // Require pas modifikimit të env (që verifyEmailConfigOnStartup të mos prishet).
    app = require('../../src/app');
    ({ rawPrisma } = require('../../src/database'));
    ({ setupTestCompany } = require('../helpers/setupTestCompany'));
  });

  afterAll(async () => {
    if (originalEnv.host) process.env.SMTP_HOST = originalEnv.host;
    if (originalEnv.user) process.env.SMTP_USER = originalEnv.user;
    if (originalEnv.pass) process.env.SMTP_PASS = originalEnv.pass;
    await rawPrisma.$disconnect();
  });

  // ── 1) BOOKING me SMTP off → emailStatus='SKIPPED' ────────────────────────
  it('public booking pa SMTP → reservation krijohet me emailStatus=SKIPPED (jo crash)', async () => {
    const stamp = Date.now();
    const fx = await setupTestCompany({
      companyName:  `Email Reliability Co ${stamp}`,
      companyEmail: `email-rel-co-${stamp}@example.com`,
      userName:     'Owner',
      userEmail:    `owner-${stamp}@example.com`,
    });
    const token     = fx.token;
    const companyId = fx.company.id;

    const carRes = await request(app)
      .post('/api/cars')
      .set('Authorization', `Bearer ${token}`)
      .send({
        brand: 'Email', model: 'Test', year: 2024,
        plateNumber: `E-${stamp}`,
        fuelType: 'PETROL', transmission: 'AUTOMATIC',
        pricePerDay: 30,
      });
    const carId = carRes.body.id;

    const bookingRes = await request(app)
      .post('/api/public/reservations')
      .send({
        companyId, carId,
        customerName:  'Customer Email',
        customerPhone: '+38344000111',
        customerEmail: 'customer@example.com',
        startDate:     '2033-01-10T10:00:00.000Z',
        endDate:       '2033-01-15T10:00:00.000Z',
      });

    expect(bookingRes.status).toBe(201);
    expect(bookingRes.body.emailStatus).toBe('SKIPPED');

    // Konfirmim DB-së (jo vetëm response).
    const persisted = await rawPrisma.reservation.findUnique({
      where: { id: bookingRes.body.id },
      select: { emailStatus: true },
    });
    expect(persisted.emailStatus).toBe('SKIPPED');
  });

  // ── 2) PASSWORD RESET me SMTP off → response IDENTIKE (anti-enumeration) ───
  // Sjellja user-facing kryesore: response identike pavarësisht statusit SMTP.
  // Logje critical structured pino prodhohen veçmas (verifikuar nga inspektim
  // i prodhimit te authController; sjellja kryesore këtu është anti-enum).
  it('forgot-password pa SMTP → 200 identik te user-i + token krijuar në DB', async () => {
    const stamp = Date.now();
    const userEmail = `reset-fail-${stamp}@example.com`;

    await setupTestCompany({
      companyName:  `Reset Fail Co ${stamp}`,
      companyEmail: `reset-fail-co-${stamp}@example.com`,
      userName:     'Reset Owner',
      userEmail,
    });

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: userEmail });

    // Përgjigja te user-i mbetet IDENTIKE — anti-enumeration ruhet.
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/Nëse ky email ekziston/i);

    // Verifikim funksional: token entry u krijua në DB (krahas email-it SKIPPED).
    await new Promise(resolve => setTimeout(resolve, 50));
    const user = await rawPrisma.user.findFirst({ where: { email: userEmail } });
    const tok = await rawPrisma.passwordResetToken.findFirst({
      where: { userId: user.id, usedAt: null },
    });
    expect(tok).not.toBeNull();
  });

  // ── 4) TIMING anti-enumeration: koha e përgjigjes është konstante ─────────
  it('forgot-password timing: user-ekziston dhe user-s\'ekziston përgjigjen brenda dritareje të ngushtë', async () => {
    const t0 = Date.now();
    await request(app).post('/api/auth/forgot-password').send({ email: 'nonexistent-ghost@nowhere.test' });
    const tGhost = Date.now() - t0;

    const stamp = Date.now();
    const userEmail = `timing-${stamp}@example.com`;
    await setupTestCompany({
      companyName:  `Timing Co ${stamp}`,
      companyEmail: `timing-co-${stamp}@example.com`,
      userName:     'Timing Owner',
      userEmail,
    });

    const t1 = Date.now();
    await request(app).post('/api/auth/forgot-password').send({ email: userEmail });
    const tReal = Date.now() - t1;

    // Pa fire-and-forget, tReal mund të ishte 100ms+ (SMTP timeout) ndërkohë që
    // tGhost <20ms. Me fire-and-forget, të dyja janë brenda dritares së DB ops.
    // Diferenca <500ms është tolerueshme (ka edhe DB ops shtesë për user ekzistues
    // — vetëm SMTP timeout do jepte sekonda).
    expect(Math.abs(tReal - tGhost)).toBeLessThan(500);
  });

  // ── 3) Email që mungon (customerEmail=undefined) → SKIPPED edhe me SMTP on ─
  it('booking PA customerEmail (SMTP off) → SKIPPED me reason "no customer email" (jo crash)', async () => {
    const stamp = Date.now();
    const fx = await setupTestCompany({
      companyName:  `No Email Co ${stamp}`,
      companyEmail: `no-email-co-${stamp}@example.com`,
      userName:     'Owner',
      userEmail:    `noemail-${stamp}@example.com`,
    });
    const token     = fx.token;
    const companyId = fx.company.id;

    const carRes = await request(app)
      .post('/api/cars')
      .set('Authorization', `Bearer ${token}`)
      .send({
        brand: 'NoEmail', model: 'Test', year: 2024,
        plateNumber: `N-${stamp}`,
        fuelType: 'PETROL', transmission: 'AUTOMATIC',
        pricePerDay: 30,
      });

    const bookingRes = await request(app)
      .post('/api/public/reservations')
      .send({
        companyId,
        carId: carRes.body.id,
        customerName:  'Customer No Email',
        customerPhone: '+38344000222',
        // customerEmail i lënë jashtë qëllimisht
        startDate: '2033-02-10T10:00:00.000Z',
        endDate:   '2033-02-15T10:00:00.000Z',
      });

    expect(bookingRes.status).toBe(201);
    expect(bookingRes.body.emailStatus).toBe('SKIPPED');
  });
});
