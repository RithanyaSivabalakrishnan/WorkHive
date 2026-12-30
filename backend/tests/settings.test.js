const nodemailer = require('nodemailer');
const db = require('../db');
const { app, request, tokenFor, login, USERS } = require('./helpers');
const { findProblems, allowedOrigins, databaseOptions } = require('../settings');

afterAll(() => db.end());

const LIVE = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(64), DB_PASSWORD: 'secret' };

describe('settings checked before the server starts', () => {
  test('a complete live setup has no problems', () => {
    expect(findProblems(LIVE)).toEqual([]);
  });

  test.each([
    ['JWT_SECRET', undefined],
    ['JWT_SECRET', 'short'],
    ['JWT_SECRET', 'replace_with_generated_secret'],
    ['DB_PASSWORD', undefined],
  ])('a live server refuses %s = %s', (name, value) => {
    const problems = findProblems({ ...LIVE, [name]: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
  });

  test('on your own computer only a missing JWT_SECRET is a problem', () => {
    expect(findProblems({ JWT_SECRET: 'short' })).toEqual([]);
    expect(findProblems({})).toHaveLength(1);
  });
});

describe('which other addresses may call the API', () => {
  test('Live Server while developing, nobody on a live server', () => {
    expect(allowedOrigins({})).toContain('http://localhost:5500');
    expect(allowedOrigins({ NODE_ENV: 'production' })).toEqual([]);
  });

  test('CORS_ORIGIN replaces the list', () => {
    expect(allowedOrigins({ NODE_ENV: 'production', CORS_ORIGIN: 'https://a.example, https://b.example/' }))
      .toEqual(['https://a.example', 'https://b.example']);
  });

  test('the server applies it', async () => {
    const from = (origin) => request(app).get('/api/health').set('Origin', origin);
    expect((await from('http://localhost:5500')).headers['access-control-allow-origin']).toBe('http://localhost:5500');
    expect((await from('https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('the database connection', () => {
  test('DB_SSL encrypts it and checks who is on the other side', () => {
    expect(databaseOptions({ DB_SSL: 'true' }).ssl).toMatchObject({ rejectUnauthorized: true, verifyIdentity: true });
    expect(databaseOptions({}).ssl).toBeUndefined();
  });

  test('a public key is accepted without encryption only on this computer or a private network', () => {
    const accepts = (env) => databaseOptions(env).allowPublicKeyRetrieval;
    expect(accepts({})).toBe(true);
    expect(accepts({ DB_HOST: 'db.example.com' })).toBe(false);
    expect(accepts({ DB_HOST: 'db.internal', DB_PRIVATE_NETWORK: 'true' })).toBe(true);
  });
});

describe('login limits behind a proxy', () => {
  const failFrom = (address) => request(app).post('/api/auth/login')
    .set('X-Real-IP', address).send({ email: 'nobody@example.com', password: 'wrong' });
  const failTimes = async (count, address) => {
    let status;
    for (let i = 0; i < count; i++) ({ status } = await failFrom(address));
    return status;
  };
  afterEach(() => { delete process.env.CLIENT_IP_HEADER; });

  test('with CLIENT_IP_HEADER, one visitor being blocked does not block another', async () => {
    process.env.CLIENT_IP_HEADER = 'x-real-ip';
    expect(await failTimes(11, '203.0.113.1')).toBe(429);
    expect(await failTimes(1, '203.0.113.2')).toBe(401);
  });

  test('without it the header is ignored, so nobody can invent addresses', async () => {
    for (let i = 0; i < 10; i++) await failFrom(`203.0.113.${10 + i}`);
    expect((await failFrom('203.0.113.99')).status).toBe(429);
  });
});

describe('a server that cannot send email', () => {
  const { EMAIL_USER } = process.env;
  beforeEach(() => { delete process.env.EMAIL_USER; nodemailer.sendMail.mockClear(); });
  afterEach(() => { process.env.EMAIL_USER = EMAIL_USER; });

  test('says so when asked for a reset code', async () => {
    const res = await request(app).post('/api/auth/forgot-password')
      .send({ work_email: USERS.employee, identifier: 'someone@example.com' });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/email/i);
  });

  test('does not let anyone switch on 2FA, which would lock them out', async () => {
    const res = await request(app).put('/api/profile/security')
      .set('Authorization', `Bearer ${await tokenFor('employee')}`)
      .send({ secondary_email: 'raj.other@example.com', two_factor_enabled: true });
    expect(res.status).toBe(503);
    expect((await login(USERS.employee)).body.requires_2fa).toBeUndefined();
  });

  test('tells a 2FA user why the login cannot continue', async () => {
    await db.query("UPDATE users SET two_factor_enabled = 1, secondary_email = 'raj.other@example.com' WHERE user_id = 4");
    const res = await login(USERS.employee);
    await db.query('UPDATE users SET two_factor_enabled = 0, secondary_email = NULL WHERE user_id = 4');
    expect(res.status).toBe(503);
    expect(nodemailer.sendMail).not.toHaveBeenCalled();
  });
});
