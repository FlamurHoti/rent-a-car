/**
 * Integration — POST /api/auth/register (single-admin bootstrap)
 *
 * Mbulon flow-in e RREGJISTRIMIT MBI HTTP (black-box), të cilin suite-t e tjera e
 * anashkalojnë me tests/helpers/setupTestCompany.js. Single-admin mode:
 *   DB bosh → 201 (bootstrap i admin-it të parë);  çdo thirrje pasuese → 403.
 *
 * Guard-i ([authController.register]) është `prisma.user.count()` GLOBAL — pa auth
 * s'ka tenant context, pra numëron të gjithë user-at. Prandaj çdo test niset nga DB
 * VËRTET bosh: beforeEach bën TRUNCATE ... CASCADE (pastron edhe tabelat varëse).
 *
 * ⚠ DESTRUKTIVE: ky skedar fshin companies+users globalisht në çdo test. Ekzekutoje
 * VETËM kundër një DB të disponueshme testimi (vendos TEST_DATABASE_URL) dhe JO
 * paralelisht me suite të tjera që mbjellin të dhëna — truncate-i do t'i prishte.
 * Rekomandohet --runInBand në një run të dedikuar.
 *
 * Run:
 *   TEST_DATABASE_URL=<url> npx jest tests/integration/register-bootstrap --runInBand
 */

'use strict';

const request = require('supertest');
const bcrypt  = require('bcryptjs');

// Env-i duhet vendosur PARA require('../../src/app') — config e lexon process.env
// në kohë importi (require('dotenv').config()).
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
process.env.NODE_ENV = 'test';

const app = require('../../src/app');
const { rawPrisma } = require('../../src/database'); // unscoped — bypass RLS me qëllim

const REGISTER = '/api/auth/register';
const VALID_PASSWORD = 'BootstrapPass1'; // up, low, digit, ≥8 → kalon password policy

/**
 * Payload bootstrap valid; `overrides` lejon mutim të një fushe të vetme për të
 * izoluar saktësisht rastin nën test (p.sh. fshi `email`, ose shkurto `password`).
 */
function validPayload(overrides = {}) {
  return {
    companyName:  'Bootstrap Co',
    companyEmail: 'bootstrap-co@register-test.invalid',
    name:         'Bootstrap Admin',
    email:        'bootstrap-admin@register-test.invalid',
    password:     VALID_PASSWORD,
    ...overrides,
  };
}

/**
 * Pastrim deterministik i gjendjes. CASCADE auto-truncates çdo tabelë që ka FK drejt
 * companies/users (cars, reservations, payments, activity_logs, *_tokens), pra guard-i
 * global `user.count()` sheh tabelë bosh dhe bootstrap-i lejohet rishtas.
 */
async function truncateAll() {
  await rawPrisma.$executeRawUnsafe(
    'TRUNCATE TABLE "companies", "users" RESTART IDENTITY CASCADE'
  );
}

beforeEach(truncateAll);

afterAll(async () => {
  await truncateAll();
  await rawPrisma.$disconnect();
}, 30_000);

describe('POST /api/auth/register — single-admin bootstrap', () => {
  test('1. DB e pastër → 201 dhe përgjigja s\'ekspozon password/hash', async () => {
    // INVARIANT: bootstrap-i i parë lejohet (DB bosh) dhe ASNJË sekret — as plaintext-i
    // as bcrypt hash-i — nuk del kurrë në response; vetëm fushat e sigurta (safeUser).
    const res = await request(app).post(REGISTER).send(validPayload());

    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({
      email: 'bootstrap-admin@register-test.invalid',
      role:  'OWNER',
    });
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.passwordHash).toBeUndefined();

    // Mbrojtje në thellësi: as plaintext-i, as ndonjë bcrypt hash kudo në body.
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(VALID_PASSWORD);
    expect(serialized).not.toMatch(/\$2[aby]\$/);

    // Bootstrap-i krijoi saktësisht 1 admin + 1 company — jo më shumë.
    expect(await rawPrisma.user.count()).toBe(1);
    expect(await rawPrisma.company.count()).toBe(1);
  });

  test('2. Thirrja e dytë → 403 (regjistrimi mbyllet pas bootstrap-it)', async () => {
    // INVARIANT: sapo ekziston qoftë edhe 1 user, çdo /register i mëtejshëm refuzohet
    // me 403 — pa rrugë self-service për kompani të reja (single-admin mbahet).
    const first = await request(app).post(REGISTER).send(validPayload());
    expect(first.status).toBe(201);

    const second = await request(app).post(REGISTER).send(validPayload({
      companyEmail: 'second-co@register-test.invalid',
      email:        'second-admin@register-test.invalid',
    }));
    expect(second.status).toBe(403);

    // Guard-i u ndal PARA çdo shkrimi: DB mbetet me vetëm admin-in origjinal.
    expect(await rawPrisma.user.count()).toBe(1);
  });

  describe('3. Payload i pavlefshëm → 400, JO 500', () => {
    // INVARIANT: gabimet e input-it kapen nga validation layer dhe kthejnë 400 të
    // strukturuar — kurrë një 500 i pakontrolluar nga Prisma/runtime; dhe asgjë s'shkruhet.
    test('email mungon → 400', async () => {
      const { email, ...noEmail } = validPayload();
      const res = await request(app).post(REGISTER).send(noEmail);

      expect(res.status).toBe(400);
      expect(res.status).not.toBe(500);
      expect(await rawPrisma.user.count()).toBe(0);
    });

    test('password shumë i shkurtër → 400', async () => {
      const res = await request(app).post(REGISTER).send(validPayload({ password: 'Ab1' }));

      expect(res.status).toBe(400);
      expect(res.status).not.toBe(500);
      expect(await rawPrisma.user.count()).toBe(0);
    });
  });

  test('4. Password ruhet i hash-uar (bcrypt), kurrë plaintext', async () => {
    // INVARIANT: kolona users.password mban një bcrypt hash që verifikon plaintext-in
    // origjinal — kurrë vetë plaintext-in. Query DIREKT në DB (rawPrisma, bypass RLS).
    const res = await request(app).post(REGISTER).send(validPayload());
    expect(res.status).toBe(201);

    const user = await rawPrisma.user.findFirstOrThrow();
    expect(user.password).not.toBe(VALID_PASSWORD);
    expect(user.password).toMatch(/^\$2[aby]\$\d{2}\$/); // strukturë bcrypt: $2b$NN$...
    expect(await bcrypt.compare(VALID_PASSWORD, user.password)).toBe(true);
  });
});
