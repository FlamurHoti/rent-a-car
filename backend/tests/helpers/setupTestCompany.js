'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// setupTestCompany — fixture for test-only company + user creation.
//
// Pse ekziston: single-admin mode bllokon /api/auth/register pas bootstrap-it të
// admin-it të parë (403). Testet kanë nevojë të mbjellin company + user pa kaluar
// nga endpoint-i (që do jepte 403), prandaj i krijojnë DIREKT via Prisma. Ky është
// bypass i qëllimshëm i flow-it të prodimit dhe duhet të mbetet VETËM në teste —
// kurrë importuar nga kodi i biznesit.
//
// Skedari i dedikuar (jo te tests/helpers/index.js) është vetë-dokumentues:
// emri thotë qartë çfarë bën, dhe kush e lexon e kupton menjëherë pse rri jashtë
// flow-it normal.
// ─────────────────────────────────────────────────────────────────────────────

const bcrypt = require('bcryptjs');
const { rawPrisma } = require('../../src/database');
const config = require('../../src/config');
const { signAccessToken } = require('../../src/utils/tokens');

/**
 * Krijon një Company + User direkt në DB (skipping /register endpoint).
 * Përdor config.bcryptRounds — testet vendosin BCRYPT_ROUNDS=4 te jest setup
 * për shpejtësi; prodimi përdor default 10.
 *
 * Të gjitha argumentet janë opsionale me default të arsyeshme. Caller-at që
 * duan kontroll mbi emrat (p.sh. për cleanup me prefix të njohur) i pasojnë
 * eksplicit; të tjerët marrin emra unikë automatikisht.
 *
 * @param {Object}  [opts]
 * @param {string}  [opts.namespace='test']      Prefix për emrat unikë (debug-helper).
 * @param {string}  [opts.role='OWNER']          User.role ('OWNER' | 'STAFF').
 * @param {string}  [opts.password='Password1']  Plaintext password (do hash-ohet).
 * @param {string}  [opts.companyName]           Override Company.name.
 * @param {string}  [opts.companyEmail]          Override Company.email (UNIQUE).
 * @param {string}  [opts.userName]              Override User.name.
 * @param {string}  [opts.userEmail]             Override User.email.
 * @returns {Promise<{company, user, token, password}>}
 *   - company: rresht Company i krijuar
 *   - user:    rresht User i krijuar (përfshirë `company` relation nëse caller bën include — këtu jo)
 *   - token:   access-token JWT i nënshkruar real (gati për Bearer header)
 *   - password: plaintext (për testet që duan ta provojnë /auth/login më pas)
 */
async function setupTestCompany(opts = {}) {
  const namespace = opts.namespace || 'test';
  const role      = opts.role      || 'OWNER';
  const password  = opts.password  || 'Password1';

  // Unik per-thirrje: timestamp + 6-char random suffix → zero kolizionë në
  // teste paralele ose në run-e të njëpasnjëshme që mbivendosin afer-millisekondë.
  const stamp = `${namespace}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const companyName  = opts.companyName  || `${stamp} Co`;
  const companyEmail = (opts.companyEmail || `${stamp}-co@test.invalid`).toLowerCase();
  const userName     = opts.userName     || 'Test Owner';
  const userEmail    = (opts.userEmail    || `${stamp}@test.invalid`).toLowerCase();

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  const company = await rawPrisma.company.create({
    data: {
      name:  companyName,
      email: companyEmail, // @unique + required në schema
    },
  });

  const user = await rawPrisma.user.create({
    data: {
      companyId: company.id,
      name:      userName,        // required në schema
      email:     userEmail,
      password:  passwordHash,    // schema e quan `password` (jo passwordHash)
      role,                        // 'OWNER' | 'STAFF'
    },
    include: { company: true },   // disa teste duan user.company te response (mirror i /register origjinal)
  });

  const token = signAccessToken(user);

  return { company, user, token, password };
}

module.exports = { setupTestCompany };
