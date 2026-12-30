// The API list in the README is written by hand. This fails when a route is missing from it,
// or when it lists a route that no longer exists.
const fs = require('fs');
const path = require('path');

const read = (file) => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

const FILES = {
  auth: '/api/auth', profile: '/api/profile', subscription: '/api/subscription', notifications: '/api/notifications',
  attendance: '/api/{role}/attendance', admin: '/api/admin', manager: '/api/manager', employee: '/api/employee', owner: '/api/owner',
};

test('the README lists exactly the routes that exist', () => {
  const actual = Object.entries(FILES).flatMap(([file, base]) =>
    [...read(`backend/routes/${file}.js`).matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)]
      .map(([, method, address]) => `${method.toUpperCase()} ${base}${address === '/' ? '' : address}`));
  const listed = [...read('README.md').matchAll(/^\| `([A-Z]+)` \| `(\/api[^`]*)`/gm)].map(([, method, address]) => `${method} ${address}`);

  expect(actual.length).toBeGreaterThan(50);
  expect(listed.sort()).toEqual([...actual, 'GET /api/health'].sort());
  expect(fs.readdirSync(path.join(__dirname, '../routes')).sort()).toEqual(Object.keys(FILES).map((f) => `${f}.js`).sort());
});
