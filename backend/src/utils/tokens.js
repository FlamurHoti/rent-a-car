'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

// 32 byte → 256-bit entropi. Token-i kalon në wire-format hex (64 chars).
const REFRESH_TOKEN_BYTES = 32;

/**
 * Lëshon access JWT me jetë të shkurtër. Payload-i është MINIMAL —
 * verifyJWT i ringarkon user-in nga DB, pra ne s'i besojmë claim-eve të tokenit
 * përveç userId-së.
 */
function signAccessToken(user) {
  return jwt.sign(
    { userId: user.id, companyId: user.companyId, role: user.role },
    config.jwt.secret,
    { expiresIn: config.jwt.accessExpiresIn }
  );
}

/**
 * Gjeneron një refresh token. Kthen plain (i kthehet vetëm një herë te klient)
 * dhe hash (ruhet në DB). Plain-i NUK ruhet kurrë — pasi ta dorëzojmë, nuk
 * mund të rikonstruktohet nga DB.
 */
function generateRefreshToken() {
  const plain = crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('hex');
  const hash = hashRefreshToken(plain);
  return { plain, hash };
}

/**
 * SHA-256 deterministike për lookup. Bcrypt do ishte gabim këtu: bcrypt është
 * për fjalëkalime me entropi të ulët; refresh-tokenet kanë 256-bit entropi
 * dhe na duhet lookup deterministik nga hash-i.
 */
function hashRefreshToken(plain) {
  return crypto.createHash('sha256').update(plain).digest('hex');
}

function refreshTokenExpiry() {
  return new Date(Date.now() + config.jwt.refreshExpiresDays * 86_400_000);
}

module.exports = {
  signAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
};
