const expo = require('jest-expo/jest-preset');

// These packages ship as ES modules only, which Jest has to compile.
const esm = 'better-auth|@better-auth|@better-fetch|better-call|nanostores|@noble|jose|defu|zod';

module.exports = {
  ...expo,
  setupFiles: ['./test/keep-fetch.js', ...expo.setupFiles, './test/use-fetch.js'],
  testMatch: ['**/test/**/*.test.ts?(x)'],
  transform: { ...expo.transform, '\\.mjs$': expo.transform['\\.[jt]sx?$'] },
  moduleFileExtensions: [
    ...(expo.moduleFileExtensions ?? ['ts', 'tsx', 'js', 'jsx', 'json']),
    'mjs',
  ],
  transformIgnorePatterns: expo.transformIgnorePatterns.map((pattern) =>
    pattern.replace('(?!', `(?!(?:${esm})(?:/|@|\\+)|`),
  ),
};
