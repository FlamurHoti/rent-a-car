const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const cookieParser = require('cookie-parser');

const config              = require('./config');
const routes              = require('./routes');
const errorHandler        = require('./middlewares/errorHandler');
const requestId           = require('./middlewares/requestId');
const { apiRateLimit }    = require('./middlewares/rateLimiter');
const { isShuttingDown }  = require('./lib/gracefulShutdown');

const app = express();

// Render/Vercel/most cloud platforms vendosen pas një reverse proxy. Pa këtë,
// req.secure është gjithmonë false (sepse soketi dëgjon HTTP) dhe Secure cookies
// nuk dërgohen siç duhet. trust proxy lejon Express të lexojë X-Forwarded-* header.
app.set('trust proxy', 1);

// ── Security headers ───────────────────────────────────────────────────────
// helmet default ka Cross-Origin-Resource-Policy: same-origin që do bllokonte
// kërkesat e frontend-it në një domain tjetër. Për një REST API JSON ndalim
// CSP (pa relevancë) dhe vendosim CORP=cross-origin.
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
}));

// ── CORS me origin allow-list ──────────────────────────────────────────────
// Callback formë sepse list-a mund të ketë disa origjine; cors lib pranon
// array por callback jep kontroll mbi mesazhin dhe logging-un.
const allowed = new Set(config.corsOrigins);
app.use(cors({
  origin(origin, cb) {
    // Origin = undefined për kërkesa same-origin ose curl/Postman (jo browser).
    // Lejojmë sepse browser-i s'do dërgojë withCredentials pa origin.
    if (!origin) return cb(null, true);
    if (allowed.has(origin)) return cb(null, true);
    return cb(new Error(`CORS: origin "${origin}" nuk është në allow-list`));
  },
  credentials: true,
  // Headers që klienti mund të lexojë nga response — duhet eksplicit me CORS.
  exposedHeaders: ['x-request-id'],
}));

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// ── Health endpoints (BEFORE shutdown middleware so they always respond) ───

// Liveness: process is alive — always 200.
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Readiness: safe to receive traffic — 503 during shutdown.
app.get('/api/health/ready', (_req, res) => {
  if (isShuttingDown()) {
    return res.status(503).json({ ok: false, reason: 'shutting_down' });
  }
  res.json({ ok: true });
});

// ── Shutdown gate ──────────────────────────────────────────────────────────
app.use((req, res, next) => {
  if (isShuttingDown()) {
    res.set('Connection', 'close');
    return res.status(503).json({ error: 'Service is shutting down. Please retry in a moment.' });
  }
  next();
});

// ── Request correlation + access log ───────────────────────────────────────
app.use(requestId);

app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    req.log.info({
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    }, 'request_completed');
  });
  next();
});

// ── Application routes ─────────────────────────────────────────────────────
app.use('/api', apiRateLimit, routes);

// ── 404 + error handler ────────────────────────────────────────────────────
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

module.exports = app;
