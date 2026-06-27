'use strict';

const { Prisma } = require('@prisma/client');
const logger = require('../utils/logger');

const isProduction = process.env.NODE_ENV === 'production';

// Mesazhe gjenerike, të sigurta për klientin. ASNJË detaj SQL, emër kolone/tabele,
// stack, apo bcrypt internals — ato shkojnë VETËM në log server-side.
const GENERIC_500 = 'Internal server error';

/**
 * Klasifikon një error të papritur (Prisma / parser / JWT / SyntaxError) në një
 * përgjigje të sigurt për klientin. Kthen GJITHMONË një mesazh të kuruar — kurrë
 * `err.message` të papërpunuar.
 *
 * @returns {{ statusCode: number, clientMessage: string, expose: boolean }}
 *   expose=true → 4xx i atribueshëm klientit; expose=false → 5xx, mesazh gjenerik.
 */
function classify(err) {
  // ── Prisma: known request errors (data-integrity, client-attributable) ──────
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002': { // unique constraint violation
        const field = normalizeTarget(err.meta && err.meta.target);
        return {
          statusCode: 409,
          clientMessage: field
            ? `A record with this ${field} already exists.`
            : 'A record with these values already exists.',
          expose: true,
        };
      }
      case 'P2025': // record required by operation not found
        return { statusCode: 404, clientMessage: 'Resource not found.', expose: true };
      case 'P2003': // foreign-key constraint failed
        return { statusCode: 409, clientMessage: 'Operation conflicts with related records.', expose: true };
      case 'P2000': // value too long for column
      case 'P2011': // null constraint violation
      case 'P2012': // missing required value
      case 'P2014': // relation violation between records
        return { statusCode: 400, clientMessage: 'Invalid input for one or more fields.', expose: true };
      default:
        // Kod Prisma i panjohur/ose server-side → 500 gjenerik, log i plotë.
        return { statusCode: 500, clientMessage: GENERIC_500, expose: false };
    }
  }

  // ── Prisma: query e ndërtuar gabim nga NE (bug programimi), JO faji i klientit ─
  if (err instanceof Prisma.PrismaClientValidationError) {
    return { statusCode: 500, clientMessage: GENERIC_500, expose: false };
  }

  // ── Prisma: lidhje/init/panik → infrastrukturë, jo input ────────────────────
  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError
  ) {
    return { statusCode: 503, clientMessage: 'Service temporarily unavailable.', expose: true };
  }

  // ── JSON i keqformuar nga express.json() ────────────────────────────────────
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    return { statusCode: 400, clientMessage: 'Malformed JSON in request body.', expose: true };
  }
  if (err.type === 'entity.too.large') {
    return { statusCode: 413, clientMessage: 'Request payload too large.', expose: true };
  }

  // ── JWT (safety net; auth middleware normalisht i kap para kësaj) ────────────
  if (err.name === 'TokenExpiredError') {
    return { statusCode: 401, clientMessage: 'Token expired.', expose: true };
  }
  if (err.name === 'JsonWebTokenError' || err.name === 'NotBeforeError') {
    return { statusCode: 401, clientMessage: 'Invalid authentication token.', expose: true };
  }

  // ── Errore me status eksplicit (p.sh. e hedhur nga një kontroller/AppError) ──
  // Konvencion http-errors: `expose` kontrollon nëse mesazhi është i sigurt për klient.
  const explicit = err.status || err.statusCode;
  if (Number.isInteger(explicit) && explicit >= 400 && explicit <= 599) {
    const expose = explicit < 500 && err.expose !== false;
    return {
      statusCode: explicit,
      clientMessage: expose && err.message ? err.message : (explicit < 500 ? 'Bad request.' : GENERIC_500),
      expose,
    };
  }

  // ── Fallback: çdo gjë e papritur → 500 gjenerik ─────────────────────────────
  return { statusCode: 500, clientMessage: GENERIC_500, expose: false };
}

/** Normalizon Prisma `meta.target` (string | string[]) në një emër fushe të lexueshëm. */
function normalizeTarget(target) {
  if (Array.isArray(target)) return target.join(', ');
  if (typeof target === 'string') return target.replace(/_key$/, '').replace(/^.*_/, '');
  return null;
}

/**
 * Express centralized error handler (4-arg signature — `next` i detyrueshëm që
 * Express ta njohë si error middleware, edhe pse i papërdorur).
 *
 * Garancitë:
 *   • 5xx → klienti merr VETËM mesazh gjenerik + requestId; ZERO stack/SQL/internals.
 *   • 4xx → mesazh i kuruar, i atribueshëm klientit.
 *   • Çdo error logohet i plotë server-side me requestId (logger redakton sekretet).
 */
function errorHandler(err, req, res, _next) {
  // CORS deny → 403 i qartë (jo 500), pa rrjedhje detajesh internas të request-it.
  if (err && typeof err.message === 'string' && err.message.startsWith('CORS:')) {
    (req.log || logger).warn(
      { event: 'cors_origin_denied', origin: req.headers.origin },
      'CORS origin denied'
    );
    return res.status(403).json({ error: 'Origin not allowed.' });
  }

  const { statusCode, clientMessage } = classify(err);
  const log = req.log || logger; // req.log mungon vetëm para requestId middleware

  // 5xx = e papritur → error (alert-worthy). 4xx = faj klienti i pritshëm → warn.
  const logPayload = {
    err,                       // pino serializon stack/code/meta; redact-i fshin sekretet
    statusCode,
    method: req.method,
    path: req.path,
    requestId: req.id,
    ...(err && err.code && { prismaCode: err.code }),
  };
  if (statusCode >= 500) log.error(logPayload, 'request_failed');
  else log.warn(logPayload, 'request_rejected');

  const body = { error: clientMessage, requestId: req.id };
  // Stack KURRË në prod; vetëm si ndihmë debug-u në dev.
  if (!isProduction && err && err.stack) body.stack = err.stack;

  res.status(statusCode).json(body);
}

module.exports = errorHandler;
