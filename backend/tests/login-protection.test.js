const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { app, request, login, tokenFor, USERS, PASSWORD } = require('./helpers');

const BACKUP = 'raj.backup@example.com';
const RAJ = 4;

beforeEach(async () => {
  nodemailer.sendMail.mockClear();
  await db.query('DELETE FROM verification_codes');
  await db.query(
    'UPDATE users SET two_factor_enabled = 1, secondary_email = ? WHERE user_id = ?', [BACKUP, RAJ]
  );
});
afterAll(async () => {
  // Other test files use Raj too
  await db.query('UPDATE users SET two_factor_enabled = 0, secondary_email = NULL WHERE user_id = ?', [RAJ]);
  await db.end();
});

// Each caller gets its own network address, so tests do not use up each other's limits.
let lastAddress = 0;
const newAddress = () => `10.0.0.${++lastAddress}`;
beforeAll(() => app.set('trust proxy', true)); // read the address from X-Forwarded-For
const post = (path, body, address = newAddress()) =>
  request(app).post(path).set('X-Forwarded-For', address).send(body);
const times = (count, make) => Promise.all(Array.from({ length: count }, (_, i) => make(i)));

const codeFromEmail = () => nodemailer.sendMail.mock.calls.at(-1)[0].html.match(/>\s*(\d{6})\s*</)[1];
const wrong = (code) => (code === '111111' ? '222222' : '111111');

async function startLogin() {
  const res = await post('/api/auth/login', { email: USERS.employee, password: PASSWORD });
  return { challenge: res.body.challenge, code: codeFromEmail() };
}
const finishLogin = (challenge, otp) => post('/api/auth/verify-2fa', { challenge, otp });
const askReset = () => post('/api/auth/forgot-password', { work_email: USERS.employee, identifier: BACKUP });
const reset = (otp, new_password = PASSWORD) =>
  post('/api/auth/reset-password', { work_email: USERS.employee, identifier: BACKUP, otp, new_password });

describe('guessing a password', () => {
  test('is stopped after 10 wrong tries, even with the right password', async () => {
    const address = newAddress();
    const attempt = (password) => post('/api/auth/login', { email: USERS.admin, password }, address);

    for (let i = 0; i < 10; i++) expect((await attempt(`wrong ${i}`)).status).toBe(401);

    const blocked = await attempt(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/too many/i);

    // The real user, at another address, can still log in
    expect((await post('/api/auth/login', { email: USERS.admin, password: PASSWORD })).status).toBe(200);
  });

  test('cannot get around the limit with spaces, capitals or accents', async () => {
    const address = newAddress();
    const spellings = [' arun@techcorp.com', 'ARUN@techcorp.com', 'Arun@TechCorp.com '];
    for (let i = 0; i < 10; i++) {
      await post('/api/auth/login', { email: spellings[i % 3], password: 'wrong' }, address);
    }
    expect((await post('/api/auth/login', { email: USERS.admin, password: PASSWORD }, address)).status).toBe(429);
    // MySQL treats ú and u as equal, so without an exact check this would be a second set of tries
    expect((await post('/api/auth/login', { email: 'arún@techcorp.com', password: PASSWORD })).status).toBe(401);
  });

  test('is stopped after 50 failures from one address, whatever the email', async () => {
    const address = newAddress();
    const [others] = await db.query('SELECT email FROM users WHERE tenant_id = 2 LIMIT 5');
    for (const { email } of others) {
      for (let i = 0; i < 10; i++) await post('/api/auth/login', { email, password: 'x' }, address);
    }

    expect((await post('/api/auth/login', { email: USERS.admin, password: PASSWORD }, address)).status).toBe(429);
  });

  test('successful logins do not count', async () => {
    const address = newAddress();
    for (let i = 0; i < 15; i++) {
      expect((await post('/api/auth/login', { email: USERS.admin, password: PASSWORD }, address)).status).toBe(200);
    }
  });

  test('is limited for the owner too', async () => {
    const address = newAddress();
    const attempt = (password) => post('/api/owner/login', { email: 'owner@workhive.example', password }, address);
    for (let i = 0; i < 10; i++) await attempt('wrong');

    expect((await attempt('owner-test-password')).status).toBe(429);
  });

  test('refuses values that are not text', async () => {
    expect((await post('/api/auth/login', { email: { a: 1 }, password: ['x'] })).status).toBe(400);
  });

  test('does not reveal a deactivated account to someone without its password', async () => {
    await db.query('UPDATE users SET is_active = 0 WHERE user_id = ?', [RAJ]);
    try {
      expect((await login(USERS.employee, 'wrong')).status).toBe(401);
    } finally {
      await db.query('UPDATE users SET is_active = 1 WHERE user_id = ?', [RAJ]);
    }
  });
});

describe('login codes (2FA)', () => {
  test('the right code logs in, once', async () => {
    const { challenge, code } = await startLogin();

    const first = await finishLogin(challenge, code);
    expect(first.status).toBe(200);
    expect(jwt.verify(first.body.data.token, process.env.JWT_SECRET).user_id).toBe(RAJ);

    expect((await finishLogin(challenge, code)).status).toBe(401);
  });

  test('is cancelled after 5 wrong tries', async () => {
    const { challenge, code } = await startLogin();
    for (let i = 0; i < 5; i++) expect((await finishLogin(challenge, wrong(code))).status).toBe(401);

    expect((await finishLogin(challenge, code)).status).toBe(401);
  });

  test('allows only 5 tries even when they all arrive together', async () => {
    const { challenge, code } = await startLogin();
    await times(30, () => finishLogin(challenge, wrong(code)));

    const [[row]] = await db.query('SELECT attempts FROM verification_codes WHERE user_id = ?', [RAJ]);
    expect(row.attempts).toBe(5);
    expect((await finishLogin(challenge, code)).status).toBe(401);
  });

  test('stops working after its time', async () => {
    const { challenge, code } = await startLogin();
    await db.query('UPDATE verification_codes SET expires_at = NOW() - INTERVAL 1 SECOND');

    expect((await finishLogin(challenge, code)).status).toBe(401);
  });

  test('expires in 10 minutes, whatever the time zone', async () => {
    await startLogin();
    const [[row]] = await db.query('SELECT TIMESTAMPDIFF(SECOND, NOW(), expires_at) AS seconds FROM verification_codes');
    expect(row.seconds).toBeGreaterThan(590);
    expect(row.seconds).toBeLessThanOrEqual(600);
  });

  test('cannot be used without passing the password step', async () => {
    const { code } = await startLogin();

    expect((await post('/api/auth/verify-2fa', { user_id: RAJ, otp: code })).status).toBe(400);
    const forged = jwt.sign({ user_id: RAJ, purpose: '2fa' }, 'wrong-secret');
    expect((await finishLogin(forged, code)).status).toBe(401);
    // Correctly signed and for the right user, but a login token, not proof of this login's password
    const session = jwt.sign({ user_id: RAJ, role: 'employee' }, process.env.JWT_SECRET);
    expect((await finishLogin(session, code)).status).toBe(401);
  });

  test('the proof of the password step is not a login token', async () => {
    const { challenge } = await startLogin();
    for (const path of ['/api/employee/tasks', '/api/profile', '/api/notifications']) {
      const res = await request(app).get(path).set('Authorization', `Bearer ${challenge}`);
      expect(res.status).toBe(403);
    }
  });

  test('is not stored in readable form', async () => {
    const { code } = await startLogin();
    const [rows] = await db.query('SELECT * FROM verification_codes');
    expect(JSON.stringify(rows)).not.toContain(code);
  });
});

describe('sending codes', () => {
  test('stops after 5 in an hour, and starts again later', async () => {
    const results = await times(8, askReset);
    expect(results.filter((r) => r.status === 200)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(3);
    expect(nodemailer.sendMail).toHaveBeenCalledTimes(5);

    await db.query('UPDATE verification_codes SET window_started_at = NOW() - INTERVAL 61 MINUTE');
    expect((await askReset()).status).toBe(200);
  });
});

describe('resetting a password', () => {
  test('works with the emailed code', async () => {
    await askReset();
    expect((await reset(codeFromEmail(), 'brand-new-password')).status).toBe(200);
    expect((await login(USERS.employee, 'brand-new-password')).status).toBe(200);

    await askReset();
    expect((await reset(codeFromEmail(), PASSWORD)).status).toBe(200);
  });

  test('is cancelled after 5 wrong codes', async () => {
    await askReset();
    const code = codeFromEmail();
    for (let i = 0; i < 5; i++) expect((await reset(wrong(code))).status).toBe(400);

    expect((await reset(code)).status).toBe(400);
  });

  test('a reset code cannot be used to log in, or the other way round', async () => {
    const { challenge, code: loginCode } = await startLogin();
    await askReset();
    const resetCode = codeFromEmail();

    if (resetCode !== loginCode) {
      expect((await finishLogin(challenge, resetCode)).status).toBe(401);
      expect((await reset(loginCode)).status).toBe(400);
    }
    expect((await finishLogin(challenge, loginCode)).status).toBe(200);
  });

  test('refuses a short password without using up the code', async () => {
    await askReset();
    const code = codeFromEmail();
    expect((await reset(code, 'short')).status).toBe(400);
    expect((await reset(code)).status).toBe(200);
  });
});

describe('profile security', () => {
  const save = async (body) => request(app).put('/api/profile/security')
    .set('Authorization', `Bearer ${await tokenForRaj()}`).send(body);
  const tokenForRaj = async () => {
    await db.query('UPDATE users SET two_factor_enabled = 0 WHERE user_id = ?', [RAJ]);
    return tokenFor('employee');
  };
  const secondaryEmail = async () =>
    (await db.query('SELECT secondary_email FROM users WHERE user_id = ?', [RAJ]))[0][0].secondary_email;

  test('changing the secondary email needs a code sent to the old one', async () => {
    const change = { secondary_email: 'new@example.com', phone: '', two_factor_enabled: false };

    expect((await save(change)).body.requires_otp).toBe(true);
    expect(await secondaryEmail()).toBe(BACKUP);

    expect((await save({ ...change, otp: codeFromEmail() })).status).toBe(200);
    expect(await secondaryEmail()).toBe('new@example.com');
  });

  test('so does removing it', async () => {
    const res = await save({ secondary_email: '', phone: '', two_factor_enabled: false });

    expect(res.body.requires_otp).toBe(true);
    expect(await secondaryEmail()).toBe(BACKUP);
  });

  test('2FA cannot be switched on without a secondary email', async () => {
    await db.query('UPDATE users SET secondary_email = NULL WHERE user_id = ?', [RAJ]);

    expect((await save({ secondary_email: '', phone: '', two_factor_enabled: true })).status).toBe(400);
  });

  test('guessing the current password is limited', async () => {
    const token = await tokenFor('manager');
    const attempt = (current_password) => request(app).put('/api/profile/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ current_password, new_password: PASSWORD, confirm_password: PASSWORD });
    for (let i = 0; i < 10; i++) expect((await attempt('wrong')).status).toBe(400);

    expect((await attempt(PASSWORD)).status).toBe(429);
  });
});

test('an admin cannot give a new employee a short password', async () => {
  const res = await request(app).post('/api/admin/employees')
    .set('Authorization', `Bearer ${await tokenFor('admin')}`)
    .send({ name: 'Short Pass', email: 'short@techcorp.com', password: '1234567', role: 'employee' });

  expect(res.status).toBe(400);
});
