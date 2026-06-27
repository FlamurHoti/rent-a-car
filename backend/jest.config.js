/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  testTimeout: 60000, // DB + HTTP round-trips can be slow on Neon free tier
  forceExit: true,    // Prevent Jest from hanging on open Prisma connections
  verbose: true,
  // Vendos BCRYPT_ROUNDS=4 PARA çdo modul-importi (përfshirë config) për shpejtësi.
  setupFiles: ['<rootDir>/tests/helpers/jest.setup.js'],
};
