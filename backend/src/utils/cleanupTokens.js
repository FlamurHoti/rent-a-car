'use strict';

const crypto = require('crypto');
const { rawPrisma } = require('../database');
const logger = require('./logger');

// Grace period në ditë. Token-at e revokuar mbahen për reuse detection —
// fshirja e tyre para grace-it do thyente atë mbrojtje (sulmuesi që sjell
// refresh të vjedhur do merrte 401 normal, pa revokim familjeje).
// 30 ditë = limit i arsyeshëm: sulmues që ruan token > 1 muaj është skenar
// jo-praktik.
const GRACE_DAYS = 30;

// Probabilistic gate: thirret nga endpoint-e user-facing si fire-and-forget.
// 10% = me një refresh çdo 15min nga 1 admin aktiv, pastrimi shkon ~1x në 2.5h.
// Më shumë do shtonte latencë; më pak do linte aplikacionin pa pastrim në
// periudha të qeta.
const CLEANUP_PROBABILITY = 0.1;

/**
 * Fshin token-at e skaduar prej > GRACE_DAYS, dhe token-at e revokuar prej
 * > GRACE_DAYS. Idempotent — i sigurt të thirret sa herë të doni.
 *
 * Logohet me jobId + parentRequestId (nëse jepet) për correlation me kërkesën
 * që e triguar.
 */
async function cleanupExpiredRefreshTokens({ parentRequestId } = {}) {
  const jobId = crypto.randomUUID();
  const cutoff = new Date(Date.now() - GRACE_DAYS * 86_400_000);
  const log = logger.child({ jobId, parentRequestId: parentRequestId || null });
  const startedAt = Date.now();

  try {
    // OR: ose skaduar para cutoff, ose revokuar para cutoff. revokedAt < cutoff
    // implikon revokedAt != null (sql krahasim me null = false).
    const result = await rawPrisma.refreshToken.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: cutoff } },
          { revokedAt: { lt: cutoff } },
        ],
      },
    });

    log.info(
      {
        event: 'refresh_tokens_cleanup',
        deletedCount: result.count,
        graceDays: GRACE_DAYS,
        cutoff: cutoff.toISOString(),
        durationMs: Date.now() - startedAt,
      },
      result.count > 0
        ? `refresh tokens cleanup: ${result.count} rows deleted`
        : 'refresh tokens cleanup: nothing to delete'
    );
    return result.count;
  } catch (err) {
    log.error(
      { event: 'refresh_tokens_cleanup_failed', err, durationMs: Date.now() - startedAt },
      'refresh tokens cleanup failed'
    );
    // Mos rethrow — caller-ët e thirrin si fire-and-forget; dështimi i pastrimit
    // s'duhet të bllokojë response-in user-facing.
    return 0;
  }
}

/**
 * Fire-and-forget gate. Thirret nga endpoint-et auth pas dorëzimit të response-it.
 * Probabilistic për të shmangur shtimin e latencës te çdo kërkesë.
 */
function maybeCleanupAsync(req) {
  if (Math.random() >= CLEANUP_PROBABILITY) return;
  // Mos await — qëllimisht "fire and forget" pas response. errors i kap funksioni.
  cleanupExpiredRefreshTokens({ parentRequestId: req?.id });
}

module.exports = {
  cleanupExpiredRefreshTokens,
  maybeCleanupAsync,
  GRACE_DAYS,
  CLEANUP_PROBABILITY,
};
