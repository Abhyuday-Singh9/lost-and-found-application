const globals = require('globals');

module.exports = [
  { ignores: ['**/node_modules/**', 'web/dist/**', 'server/uploads/**'] },
  {
    files: ['server/**/*.js', 'scripts/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: globals.node },
    rules: { 'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }], 'no-undef': 'error' },
  },
];
