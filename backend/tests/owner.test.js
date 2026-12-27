const jwt = require('jsonwebtoken');
const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

afterAll(() => db.end());

const EMAIL = 'owner@workhive.example';
const PASSWORD = 'owner-test-password';
const ownerLogin = (body) => request(app).post('/api/owner/login').send(body);
const get = (path, token) => {
  const req = request(app).get(path);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};
const ownerToken = async () => (await ownerLogin({ email: EMAIL, password: PASSWORD })).body.data.token;

describe('owner login', () => {
  test('gives a one-hour owner token that belongs to no company', async () => {
    const res = await ownerLogin({ email: ' Owner@WorkHive.example ', password: PASSWORD });

    expect(res.status).toBe(200);
    const payload = jwt.verify(res.body.data.token, process.env.JWT_SECRET);
    expect(payload.role).toBe('owner');
    expect(payload.tenant_id).toBeUndefined();
    expect(payload.exp - payload.iat).toBe(3600);
  });

  test('gives the same answer for a wrong email and a wrong password', async () => {
    const wrongEmail = await ownerLogin({ email: 'x@example.com', password: PASSWORD });
    const wrongPassword = await ownerLogin({ email: EMAIL, password: 'wrong' });

    expect(wrongEmail.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(wrongEmail.body).toEqual(wrongPassword.body);
  });

  test.each([
    ['nothing', undefined],
    ['values that are not text', { email: { a: 1 }, password: ['x'] }],
  ])('refuses %s', async (_name, body) => {
    expect((await ownerLogin(body)).status).toBe(401);
  });

  test('is switched off when the owner account is not set up', async () => {
    const hash = process.env.OWNER_PASSWORD_HASH;
    delete process.env.OWNER_PASSWORD_HASH;
    try {
      expect((await ownerLogin({ email: EMAIL, password: PASSWORD })).status).toBe(503);
    } finally {
      process.env.OWNER_PASSWORD_HASH = hash;
    }
  });
});

describe('owner data', () => {
  test('is shown to the owner', async () => {
    const res = await get('/api/owner/organisations', await ownerToken());

    expect(res.status).toBe(200);
    expect(res.body.data.orgs.length).toBeGreaterThanOrEqual(3);
  });

  test('is refused without a login', async () => {
    const res = await get('/api/owner/organisations');

    expect(res.status).toBe(401);
    expect(res.body.data).toBeUndefined();
  });

  test.each(['admin', 'manager', 'employee'])('is refused to a company %s', async (role) => {
    expect((await get('/api/owner/organisations', await tokenFor(role))).status).toBe(403);
  });
});

test('nobody can create bills by opening a link', async () => {
  const count = async () => (await db.query('SELECT COUNT(*) AS n FROM billing_summary'))[0][0].n;
  const before = await count();

  expect((await get('/api/owner/run-billing')).status).toBe(401);
  expect((await get('/api/owner/run-billing', await ownerToken())).status).toBe(404);
  expect(await count()).toBe(before);
});

test.each([
  '/api/admin/projects', '/api/manager/projects', '/api/employee/tasks',
  '/api/profile', '/api/notifications', '/api/subscription/status',
])('an owner token does not open %s', async (path) => {
  expect((await get(path, await ownerToken())).status).toBe(403);
});
