const db = require('../db');
const { app, request, login, USERS } = require('./helpers');

afterAll(() => db.end());

const validForm = (changes = {}) => ({
  org_name: 'Acme Studio',
  admin_name: 'Nila Raman',
  admin_email: 'nila@acme.example',
  admin_password: 'long-enough-1',
  secondary_email: 'nila.backup@example.com',
  phone: '+91 98765 43210',
  two_factor_enabled: false,
  ...changes,
});
const register = (body) => request(app).post('/api/auth/register').send(body);

async function planOf(tenantId) {
  const [[tenant]] = await db.query('SELECT plan FROM tenants WHERE tenant_id = ?', [tenantId]);
  return tenant.plan;
}
async function countTenants() {
  const [[row]] = await db.query('SELECT COUNT(*) AS n FROM tenants');
  return row.n;
}

describe('POST /api/auth/register', () => {
  test('creates a company whose admin can log in', async () => {
    const res = await register(validForm());

    expect(res.status).toBe(201);
    expect(await planOf(res.body.data.tenant_id)).toBe('free');

    const session = await login('nila@acme.example', 'long-enough-1');
    expect(session.status).toBe(200);
    expect(session.body.data.user).toMatchObject({
      name: 'Nila Raman', role: 'admin', org_name: 'Acme Studio',
    });
  });

  test('ignores a paid plan sent by the caller', async () => {
    const res = await register(validForm({
      admin_email: 'sneaky@acme.example', secondary_email: 'sneaky2@example.com', plan: 'enterprise',
    }));

    expect(res.status).toBe(201);
    expect(await planOf(res.body.data.tenant_id)).toBe('free');
  });

  test('rejects an email that is already registered, in any letter case', async () => {
    const res = await register(validForm({
      admin_email: USERS.admin.toUpperCase(), secondary_email: 'other@example.com',
    }));

    expect(res.status).toBe(409);
  });

  test.each([
    ['a missing company name', { org_name: '   ' }],
    ['a missing name', { admin_name: '' }],
    ['a badly formed email', { admin_email: 'not-an-email' }],
    ['a password under 8 characters', { admin_password: 'short' }],
    ['a value that is not text', { admin_email: { a: 1 } }],
    ['a company name too long for the database', { org_name: 'x'.repeat(151) }],
    ['a badly formed secondary email', { secondary_email: 'nope' }],
    ['the same address for both emails', { secondary_email: 'new@acme.example' }],
    ['2FA without a secondary email to send codes to', { two_factor_enabled: true, secondary_email: '' }],
  ])('rejects %s and saves nothing', async (_name, change) => {
    const before = await countTenants();

    const res = await register(validForm({
      admin_email: 'new@acme.example', secondary_email: 'new.backup@example.com', ...change,
    }));

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
    expect(await countTenants()).toBe(before);
  });

  test('two identical sign-ups at once create one account', async () => {
    const form = validForm({ admin_email: 'twice@acme.example', secondary_email: 'twice2@example.com' });

    const results = await Promise.all([register(form), register(form)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});
