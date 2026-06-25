/**
 * Email FAILED scenario — SMTP i KONFIGURUAR por sendMail rrëzohet.
 *
 * Ky është rasti më i mundshëm në prod (SMTP keq-konfiguruar, kredencialet
 * gabim, host i paarritshëm). Aktualisht nuk mbulohej nga testet e tjera që
 * vetëm largojnë env vars (SKIPPED path).
 *
 * Mock-im i nodemailer në top të file-it për të mos ndikuar testet e tjera —
 * Jest e izolon mock-in te ky file.
 */

// Mock i nodemailer NË TOP të file-it (para çdo require te email.js).
// sendMail gjithmonë throws → çdo dërgim do prodhojë status='FAILED'.
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({
    sendMail: jest.fn().mockRejectedValue(
      Object.assign(new Error('SMTP connection refused'), { code: 'ECONNREFUSED' })
    ),
  })),
}));

const request = require('supertest');

// Redirect te DB-ja e testit PARA çdo require të src/config (që ndodh në beforeAll).
// Pa këtë, dotenv ngarkon DATABASE_URL nga .env → Neon primar (rrezik prodimi).
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe('Email FAILED — SMTP configured but sendMail throws', () => {
  let app;
  let rawPrisma;
  let originalEnv;
  let setupTestCompany;

  beforeAll(() => {
    // Vendos SMTP env vars që isEmailEnabled() → true; mock-i e ka kapur sendMail.
    originalEnv = {
      host: process.env.SMTP_HOST,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    };
    process.env.SMTP_HOST = 'smtp.mock.test';
    process.env.SMTP_USER = 'mock-user';
    process.env.SMTP_PASS = 'mock-pass';

    app = require('../../src/app');
    ({ rawPrisma } = require('../../src/database'));
    ({ setupTestCompany } = require('../helpers/setupTestCompany'));
  });

  afterAll(async () => {
    if (originalEnv.host) process.env.SMTP_HOST = originalEnv.host; else delete process.env.SMTP_HOST;
    if (originalEnv.user) process.env.SMTP_USER = originalEnv.user; else delete process.env.SMTP_USER;
    if (originalEnv.pass) process.env.SMTP_PASS = originalEnv.pass; else delete process.env.SMTP_PASS;
    await rawPrisma.$disconnect();
  });

  // ── 1) BOOKING me sendMail throws → reservation krijohet me emailStatus=FAILED ─
  // Sjellja kryesore: booking-u s'rrëzohet edhe nëse SMTP dështon (jo-bllokues),
  // dhe statusi FAILED ruhet në DB. Logje structured pino prodhohen veçmas
  // (event=email_failed me code/reason); verifikohen jashtë këtij testi sepse
  // pino shkruan te stdout JSON, jo console.* — për të kapur, do duhej një
  // pino transport mock që është më i ndërlikuar se vlera që sjell.
  it('public booking me SMTP që rrëzohet → reservation.emailStatus=FAILED (booking jo-bllokues)', async () => {
    const stamp = Date.now();
    const fx = await setupTestCompany({
      companyName:  `Email Failed Co ${stamp}`,
      companyEmail: `email-failed-co-${stamp}@example.com`,
      userName:     'Owner',
      userEmail:    `failed-owner-${stamp}@example.com`,
    });
    const token     = fx.token;
    const companyId = fx.company.id;

    const carRes = await request(app)
      .post('/api/cars')
      .set('Authorization', `Bearer ${token}`)
      .send({
        brand: 'Failed', model: 'SMTP', year: 2024,
        plateNumber: `F-${stamp}`,
        fuelType: 'PETROL', transmission: 'AUTOMATIC',
        pricePerDay: 30,
      });

    const bookingRes = await request(app)
      .post('/api/public/reservations')
      .send({
        companyId,
        carId: carRes.body.id,
        customerName:  'Failed Customer',
        customerPhone: '+38344000333',
        customerEmail: 'will-fail@example.com',
        startDate:     '2034-01-10T10:00:00.000Z',
        endDate:       '2034-01-15T10:00:00.000Z',
      });

    // Booking sukseson 201 edhe pse email dështoi (jo-bllokues).
    expect(bookingRes.status).toBe(201);
    expect(bookingRes.body.emailStatus).toBe('FAILED');

    // DB persistim i statusit FAILED.
    const persisted = await rawPrisma.reservation.findUnique({
      where: { id: bookingRes.body.id },
      select: { emailStatus: true },
    });
    expect(persisted.emailStatus).toBe('FAILED');
  });

  // ── 2) PASSWORD RESET me sendMail throws → 200 identik (anti-enumeration) ──
  // Logje critical structured pino (event=password_reset_email_undelivered me
  // severity=critical) prodhohen veçmas — sjellja user-facing (200 generic)
  // është gardiani kryesor i sigurisë dhe verifikohet këtu.
  it('forgot-password me SMTP që rrëzohet → 200 identik (fire-and-forget, anti-enum)', async () => {
    const stamp = Date.now();
    const userEmail = `failed-reset-${stamp}@example.com`;

    await setupTestCompany({
      companyName:  `Failed Reset Co ${stamp}`,
      companyEmail: `failed-reset-co-${stamp}@example.com`,
      userName:     'Reset Owner',
      userEmail,
    });

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: userEmail });

    // Anti-enum: përgjigja gjenerike pavarësisht dështimit SMTP.
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/Nëse ky email ekziston/i);

    // Prit fire-and-forget .then() të mbarojë; verifiko që token ekziston në
    // DB (forgot-password krijoi entry edhe pse email dështoi).
    await new Promise(resolve => setTimeout(resolve, 50));
    const user = await rawPrisma.user.findFirst({ where: { email: userEmail } });
    const tok = await rawPrisma.passwordResetToken.findFirst({
      where: { userId: user.id, usedAt: null },
    });
    expect(tok).not.toBeNull();
  });
});
