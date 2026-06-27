const { prisma } = require('../database');
const logger = require('./logger');

/**
 * Log an action for dashboard activity feed. Fire-and-forget.
 */
async function logActivity({ userId, companyId, action, entityType, entityId, details }) {
  try {
    await prisma.activityLog.create({
      data: {
        userId,
        companyId,
        action,
        entityType,
        entityId: entityId || null,
        details: details != null ? (typeof details === 'string' ? details : JSON.stringify(details)) : null,
      },
    });
  } catch (err) {
    logger.error(
      { event: 'activity_log_failed', err, action, entityType, entityId, userId, companyId },
      'activity log persist failed'
    );
  }
}

module.exports = { logActivity };
