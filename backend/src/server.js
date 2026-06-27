const logger = require('./utils/logger');
const app    = require('./app');
const config = require('./config');
const { rawPrisma }              = require('./database');
const { setupGracefulShutdown }  = require('./lib/gracefulShutdown');
const { verifyEmailConfigOnStartup } = require('./utils/email');

// app.listen() returns a Node http.Server — we need the reference to call
// server.close() during graceful shutdown.
const server = app.listen(config.port, () => {
  logger.info(
    { event: 'server_started', port: config.port, env: config.nodeEnv },
    `Rent-a-Car API running on port ${config.port}`
  );
  // Log i fortë në startup nëse SMTP s'është konfiguruar — që dev/ops ta dinë
  // menjëherë, jo vetëm kur dështon dërgimi i parë.
  verifyEmailConfigOnStartup();
});

// Register SIGTERM, SIGINT, uncaughtException, unhandledRejection handlers.
// Pass rawPrisma (the base PrismaClient) — it owns the actual connection pool.
setupGracefulShutdown(server, rawPrisma);
