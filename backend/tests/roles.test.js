const jwt = require('jsonwebtoken');
const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

afterAll(() => db.end());

const PAGES = {
  admin: '/api/admin/projects',
  manager: '/api/manager/projects',
  employee: '/api/employee/tasks',
};
const ROLES = Object.keys(PAGES);
const get = (path, token) => request(app).get(path).set('Authorization', `Bearer ${token}`);

describe('role-based access', () => {
  const tokens = {};
  beforeAll(async () => {
    for (const role of ROLES) tokens[role] = await tokenFor(role);
  });

  // Every role against every area: 3 x 3 = 9 combinations
  const cases = ROLES.flatMap((role) =>
    ROLES.map((area) => [role, area, role === area ? 200 : 403])
  );
  test.each(cases)('%s opening the %s area gets %i', async (role, area, expected) => {
    const res = await get(PAGES[area], tokens[role]);
    expect(res.status).toBe(expected);
  });
});

describe('token checks', () => {
  test('no token is rejected', async () => {
    const res = await request(app).get(PAGES.admin);
    expect(res.status).toBe(401);
  });

  test('a token signed with another secret is rejected', async () => {
    const forged = jwt.sign({ user_id: 1, tenant_id: 1, role: 'admin' }, 'wrong-secret');
    const res = await get(PAGES.admin, forged);
    expect(res.status).toBe(401);
  });

  test('an expired token is rejected', async () => {
    const expired = jwt.sign({ user_id: 1, tenant_id: 1, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: -1 });
    const res = await get(PAGES.admin, expired);
    expect(res.status).toBe(401); // the dashboards go to the login page on 401 only
    expect(res.body.error).toMatch(/expired/i);
  });
});
