// Finds likely mistakes (unused or undefined names, unreachable code):  npm run lint
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  js.configs.recommended,
  {
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    // Express knows an error handler by its four parameters, so "next" must stay even if unused
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^next$' }] },
  },
  { files: ['tests/**', '__mocks__/**'], languageOptions: { globals: globals.jest } },
];
