const db = require('../db');
const { app, request, login, tokenFor } = require('./helpers');

const PRIYA = 5; // employee, TechCorp
const THEIRS = 12; // employee, Innovatech
const tokens = {};

beforeAll(async () => {
  for (const role of ['admin', 'manager', 'employee']) tokens[role] = await tokenFor(role);
});
afterEach(() => db.query('UPDATE users SET is_active = 1'));
afterAll(() => db.end());

const call = (role, method, path, body) =>
  request(app)[method](`/api${path}`).set('Authorization', `Bearer ${tokens[role]}`).send(body);
const setActive = (id, is_active, role = 'admin') =>
  call(role, 'patch', `/admin/employees/${id}/status`, { is_active });
const isActive = async (id) =>
  (await db.query('SELECT is_active FROM users WHERE user_id = ?', [id]))[0][0].is_active === 1;

describe('deactivating staff', () => {
  test('ends their session, blocks login, and can be undone', async () => {
    const session = (await login('priya@techcorp.com')).body.data.token;
    const useSession = () =>
      request(app).get('/api/employee/tasks').set('Authorization', `Bearer ${session}`);
    expect((await useSession()).status).toBe(200);

    expect((await setActive(PRIYA, false)).status).toBe(200);
    expect((await useSession()).status).toBe(401);
    expect((await login('priya@techcorp.com')).status).toBe(403);

    expect((await setActive(PRIYA, true)).status).toBe(200);
    expect((await login('priya@techcorp.com')).status).toBe(200);
    expect((await useSession()).status).toBe(401); // old sessions stay closed
  });

  test('keeps their work', async () => {
    const count = async () =>
      (await db.query('SELECT COUNT(*) AS n FROM tasks WHERE assigned_to = ?', [PRIYA]))[0][0].n;
    const before = await count();
    expect(before).toBeGreaterThan(0);

    await setActive(PRIYA, false);

    expect(await count()).toBe(before);
  });

  test('is not possible for an admin, so a company always has one', async () => {
    expect((await setActive(1, false)).status).toBe(403);
    expect(await isActive(1)).toBe(true);
  });

  test("is not possible for another company's staff", async () => {
    expect((await setActive(THEIRS, false)).status).toBe(404);
    expect(await isActive(THEIRS)).toBe(true);
  });

  test.each(['manager', 'employee'])('is not possible for a %s', async (role) => {
    expect((await setActive(PRIYA, false, role)).status).toBe(403);
    expect(await isActive(PRIYA)).toBe(true);
  });

  test.each([undefined, 'false', 0, null])('refuses the unclear value %p', async (value) => {
    expect((await setActive(PRIYA, value)).status).toBe(400);
    expect(await isActive(PRIYA)).toBe(true);
  });
});

test('deactivated staff cannot be given new work', async () => {
  await setActive(PRIYA, false);

  expect((await call('admin', 'post', '/admin/tasks', { project_id: 1, name: 'x', assigned_to: PRIYA })).status).toBe(400);
  expect((await call('admin', 'post', '/admin/teams/2/members', { user_id: PRIYA })).status).toBe(400);
  const task = await call('manager', 'post', '/manager/tasks', { project_id: 1, title: 'x' });
  const assign = await call('manager', 'put', `/manager/tasks/${task.body.data.task_id}/assign`, { user_id: PRIYA });
  expect(assign.status).toBeGreaterThanOrEqual(400);
  expect(assign.status).toBeLessThan(500);
});

describe('deleting staff', () => {
  test('who manage a team is refused with useful advice', async () => {
    const res = await call('admin', 'delete', '/admin/employees/2');

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/deactivate/i);
    expect(res.body.error).not.toMatch(/constraint|foreign|saas_pm/i);
    expect(await isActive(2)).toBe(true);
  });

  test('still works for someone without such records', async () => {
    const made = await call('admin', 'post', '/admin/employees', {
      name: 'New Person', email: 'new.person@techcorp.com', password: 'password123', role: 'employee',
    });
    expect((await call('admin', 'delete', `/admin/employees/${made.body.data.user_id}`)).status).toBe(200);
  });
});
