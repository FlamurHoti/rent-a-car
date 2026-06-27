'use strict';

const pino = require('pino');
const config = require('../config');

const isProduction = config.nodeEnv === 'production';
const level = process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug');

// Redaktim i fushave të ndjeshme. Pa to, request bodies dhe headers do të
// rrjedhin password-e/JWT/token-a në logs (rrezik OWASP A09 — logging i
// pasigurt).
const redact = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'req.body.password',
    'req.body.newPassword',
    'req.body.currentPassword',
    'req.body.token',
    'headers.authorization',
    'headers.cookie',
    'body.password',
    'body.newPassword',
    'body.token',
    '*.password',
    '*.newPassword',
    '*.currentPassword',
    '*.token',
    '*.tokenHash',
    '*.authorization',
  ],
  censor: '[REDACTED]',
};

const baseOptions = {
  level,
  redact,
  base: { service: 'rentks-api', env: config.nodeEnv },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level(label) { return { level: label }; },
  },
};

// Dev → pino-pretty (i lexueshëm, me ngjyra). Prod → JSON i papërpunuar
// në stdout (Render i kap si structured logs pa konfigurim shtesë).
const transport = isProduction
  ? undefined
  : {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:HH:MM:ss.l',
        ignore: 'pid,hostname,service,env',
        singleLine: false,
      },
    };

const logger = pino(transport ? { ...baseOptions, transport } : baseOptions);

module.exports = logger;
