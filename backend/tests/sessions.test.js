// A login token lasts up to 7 days. These tests check that losing access does not wait that long.
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const db = require('../db');
const { app, request, login, PASSWORD } = require('./helpers');

afterAll(() => db.end());

const TASKS = '/api/employee/tasks';
const get = (path, token) => request(app).get(path).set('Authorization', `Bearer ${token}`);

// A new employee for each test, so nothing here affects the sample users
let count = 0;
let user;
beforeEach(async () => {
  const email = `session${++count}@techcorp.com`;
  const backup = `session${count}.backup@example.com`;
  const [[raj]] = await db.query("SELECT password_hash FROM users WHERE email = 'raj@techcorp.com'");
  const [result] = await db.query(
    `INSERT INTO users (tenant_id, role_id, first_name, last_name, email, secondary_email, password_hash)
     VALUES (1, 3, 'Session', 'Test', ?, ?, ?)`,
    [email, backup, raj.password_hash]
  );
  user = { id: result.insertId, email, backup };
});
const newSession = async (password = PASSWORD) => (await login(user.email, password)).body.data.token;

const changePassword = (token, new_password) =>
  request(app).put('/api/profile/password').set('Authorization', `Bearer ${token}`)
    .send({ current_password: PASSWORD, new_password, confirm_password: new_password });

describe('a token stops working at once when the user', () => {
  test.each([
    ['is deactivated', 'UPDATE users SET is_active = 0 WHERE user_id = ?'],
    ['is deleted', 'DELETE FROM users WHERE user_id = ?'],
    ['gets another role', 'UPDATE users SET role_id = 2 WHERE user_id = ?'],
  ])('%s', async (_name, sql) => {
    const token = await newSession();
    expect((await get(TASKS, token)).status).toBe(200);

    await db.query(sql, [user.id]);

    for (const path of [TASKS, '/api/profile', '/api/notifications']) {
      expect((await get(path, token)).status).toBe(401);
    }
  });
});

test('after a role change, a new login gets the new role', async () => {
  await db.query('UPDATE users SET role_id = 2 WHERE user_id = ?', [user.id]);
  const token = await newSession();

  expect((await get('/api/manager/projects', token)).status).toBe(200);
  expect((await get(TASKS, token)).status).toBe(403);
});

describe('changing the password', () => {
  test('ends the other sessions but keeps this one signed in', async () => {
    const laptop = await newSession();
    const phone = await newSession();

    const res = await changePassword(laptop, 'another-password');

    expect(res.status).toBe(200);
    expect((await get(TASKS, res.body.data.token)).status).toBe(200);
    expect((await get(TASKS, phone)).status).toBe(401);
    expect((await get(TASKS, laptop)).status).toBe(401); // replaced by the new token
  });

  test('changes nothing when the current password is wrong', async () => {
    const token = await newSession();
    await request(app).put('/api/profile/password').set('Authorization', `Bearer ${token}`)
      .send({ current_password: 'wrong', new_password: 'another-password', confirm_password: 'another-password' });

    expect((await get(TASKS, token)).status).toBe(200);
  });
});

test('resetting a forgotten password ends every session', async () => {
  const stolen = await newSession();
  const contact = { work_email: user.email, identifier: user.backup };
  await request(app).post('/api/auth/forgot-password').send(contact);
  const otp = nodemailer.sendMail.mock.calls.at(-1)[0].html.match(/>\s*(\d{6})\s*</)[1];

  await request(app).post('/api/auth/reset-password').send({ ...contact, otp, new_password: 'another-password' });

  expect((await get(TASKS, stolen)).status).toBe(401);
  expect((await get(TASKS, await newSession('another-password'))).status).toBe(200);
});

test('a token made before this check existed still works until something changes', async () => {
  const old = jwt.sign(
    { user_id: user.id, tenant_id: 1, role: 'employee', email: user.email }, process.env.JWT_SECRET
  );
  expect((await get(TASKS, old)).status).toBe(200);

  await db.query('UPDATE users SET token_version = token_version + 1 WHERE user_id = ?', [user.id]);
  expect((await get(TASKS, old)).status).toBe(401);
});

describe('signing out all other devices', () => {
  const signOutOthers = (token) =>
    request(app).post('/api/profile/sign-out-others').set('Authorization', `Bearer ${token}`);

  test('ends them, but not the one it was asked from', async () => {
    const laptop = await newSession();
    const phone = await newSession();

    const res = await signOutOthers(laptop);

    expect(res.status).toBe(200);
    expect((await get(TASKS, phone)).status).toBe(401);
    expect((await get(TASKS, res.body.data.token)).status).toBe(200);
    expect((await newSession())).toBeTruthy(); // the password still works
  });

  test('needs a login', async () => {
    expect((await request(app).post('/api/profile/sign-out-others')).status).toBe(401);
  });
});
