const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const db = require('../db');
const { login, USERS, PASSWORD } = require('./helpers');

afterAll(() => db.end());

describe('POST /api/auth/login', () => {
  test('returns a token holding the user, tenant and role', async () => {
    const res = await login(USERS.admin);

    expect(res.status).toBe(200);
    const payload = jwt.verify(res.body.data.token, process.env.JWT_SECRET);
    expect(payload).toMatchObject({ user_id: 1, tenant_id: 1, role: 'admin' });
  });

  test('never returns the password hash', async () => {
    const res = await login(USERS.admin);

    expect(JSON.stringify(res.body)).not.toContain('$2a$');
  });

  test('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await login(USERS.admin, 'not-the-password');
    const unknownEmail = await login('nobody@example.com');

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  test('rejects a request without a password', async () => {
    const res = await login(USERS.admin, '');

    expect(res.status).toBe(400);
  });

  test('rejects a deactivated user', async () => {
    await db.query('UPDATE users SET is_active = 0 WHERE email = ?', [USERS.employee]);
    try {
      const res = await login(USERS.employee);
      expect(res.status).toBe(403);
      expect(res.body.data).toBeUndefined();
    } finally {
      await db.query('UPDATE users SET is_active = 1 WHERE email = ?', [USERS.employee]);
    }
  });

  test('with 2FA on, emails a code and does not return a token yet', async () => {
    await db.query(
      'UPDATE users SET two_factor_enabled = 1, secondary_email = ? WHERE email = ?',
      ['meena.backup@example.com', USERS.manager]
    );
    try {
      const res = await login(USERS.manager, PASSWORD);

      expect(res.body.requires_2fa).toBe(true);
      expect(res.body.data).toBeUndefined();
      expect(nodemailer.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'meena.backup@example.com' })
      );
    } finally {
      await db.query(
        'UPDATE users SET two_factor_enabled = 0, secondary_email = NULL WHERE email = ?',
        [USERS.manager]
      );
    }
  });
});
