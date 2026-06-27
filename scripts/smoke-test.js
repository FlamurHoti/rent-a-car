#!/usr/bin/env node
/**
 * Post-deploy smoke test.
 *
 * Godet endpoint-et kritike kundër një BASE_URL (env var). Synimi: konfirmim
 * 30-sekondësh që deploy-i është live dhe ka konektivitet të plotë:
 * health → register → login → public listing.
 *
 * Run:
 *   node scripts/smoke-test.js                                   # localhost:5000
 *   BASE_URL=https://rentks-api.onrender.com node scripts/smoke-test.js
 *
 * Output: ✓/✗ per check + exit 0 (all pass) ose 1 (any fail).
 *
 * Cleanup: skripti krijon një Company + User real. Email-i përfundon në
 * "@smoke-test.invalid" dhe ka prefiks unik run-i — printohet komanda SQL e
 * pastrimit në fund.
 */

'use strict';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:5000').replace(/\/+$/, '');
const RUN_ID   = `smoke_${Date.now()}`;
const TEST_EMAIL = `${RUN_ID}_user@smoke-test.invalid`;
const TEST_CO    = `${RUN_ID}_co@smoke-test.invalid`;
const TEST_PW    = 'SmokeTest1';

const results = [];

function record(name, ok, info) {
  results.push({ name, ok });
  const icon = ok ? '✓' : '✗';
  console.log(`${icon} ${name}${info ? ' — ' + info : ''}`);
}

async function call(method, path, body, headers) {
  const url = `${BASE_URL}${path}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch { /* non-json response */ }
    return {
      status:    res.status,
      body:      json,
      ms:        Date.now() - t0,
      requestId: res.headers.get('x-request-id') || null,
    };
  } catch (err) {
    return { error: err.message, ms: Date.now() - t0 };
  }
}

async function main() {
  console.log(`[smoke] target: ${BASE_URL}`);
  console.log(`[smoke] run id: ${RUN_ID}\n`);

  // 1. Liveness
  let r = await call('GET', '/api/health');
  record('GET /api/health', r.status === 200, `${r.status} (${r.ms}ms)`);

  // 2. Readiness
  r = await call('GET', '/api/health/ready');
  record('GET /api/health/ready', r.status === 200, `${r.status} (${r.ms}ms)`);

  // 3. Register
  r = await call('POST', '/api/auth/register', {
    companyName:  `${RUN_ID} Smoke Co`,
    companyEmail: TEST_CO,
    name:         'Smoke User',
    email:        TEST_EMAIL,
    password:     TEST_PW,
  });
  const registerOK = r.status === 201 && r.body && typeof r.body.token === 'string';
  record('POST /api/auth/register', registerOK, `${r.status} (${r.ms}ms)`);

  // 4. Login
  r = await call('POST', '/api/auth/login', {
    email: TEST_EMAIL, password: TEST_PW,
  });
  const loginOK = r.status === 200 && r.body && typeof r.body.token === 'string';
  record('POST /api/auth/login', loginOK, `${r.status} (${r.ms}ms)`);

  // 5. Public listing (no auth)
  r = await call('GET', '/api/public/companies');
  const publicOK = r.status === 200 && Array.isArray(r.body);
  record('GET /api/public/companies', publicOK, `${r.status} (${r.ms}ms)`);

  // Summary
  const passed = results.filter(x => x.ok).length;
  const failed = results.length - passed;
  console.log(`\n[smoke] ${passed}/${results.length} passed.`);

  // Cleanup hint (skripti lë një Company te DB)
  console.log('\n[smoke] cleanup hint (Company krijuar nga ky run):');
  console.log(`  psql>  DELETE FROM "Company" WHERE email = '${TEST_CO}';`);
  console.log(`  (Cascade: User, Car, Reservation, Payment, ActivityLog.)`);

  if (failed > 0) {
    console.log('\n[smoke] FAILED:');
    results.filter(x => !x.ok).forEach(x => console.log(`  - ${x.name}`));
    process.exit(1);
  }
  console.log('\n[smoke] ALL PASS');
  process.exit(0);
}

main().catch(err => {
  console.error('[smoke] uncaught:', err.stack || err);
  process.exit(2);
});
