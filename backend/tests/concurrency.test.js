// Sends many requests at the same moment. One at a time, all of these passed even
// when the code was wrong: bugs like this appear only when requests overlap.
const db = require('../db');
const { app, request, login } = require('./helpers');

const AT_ONCE = 30; // must be more than the 10 connections in db.js
const tokens = {};

beforeAll(async () => {
  const emails = { techcorp: 'arun@techcorp.com', innovatech: 'kavya@innovatech.com', startup: 'vikram@startupnest.com' };
  for (const [name, email] of Object.entries(emails)) {
    tokens[name] = (await login(email)).body.data.token;
  }
  await db.query("UPDATE tenants SET plan = 'enterprise' WHERE tenant_id IN (1, 2)");
});
afterAll(() => db.end());

const post = (path, company, body) =>
  request(app).post(path).set('Authorization', `Bearer ${tokens[company]}`).send(body);
const times = (count, make) => Promise.all(Array.from({ length: count }, (_, i) => make(i)));
const count = async (table, tenantId) =>
  (await db.query('SELECT COUNT(*) AS n FROM ?? WHERE tenant_id = ?', [table, tenantId]))[0][0].n;
const statuses = (responses, code) => responses.filter((r) => r.status === code).length;

describe('each request gets the ID of what it created', () => {
  test('projects, with two companies creating at once', async () => {
    const results = await times(AT_ONCE, async (i) => {
      const name = `project ${i}`;
      const res = await post('/api/admin/projects', i % 2 ? 'techcorp' : 'innovatech', { name });
      const [[row]] = await db.query('SELECT name FROM projects WHERE project_id = ?', [res.body.data?.project_id ?? 0]);
      return { expected: name, actual: row?.name };
    });

    for (const { expected, actual } of results) expect(actual).toBe(expected);
  });

  test('tasks', async () => {
    const results = await times(AT_ONCE, async (i) => {
      const name = `task ${i}`;
      const res = await post('/api/admin/tasks', 'techcorp', { project_id: 1, name });
      const [[row]] = await db.query('SELECT name FROM tasks WHERE task_id = ?', [res.body.data?.task_id ?? 0]);
      return { expected: name, actual: row?.name };
    });

    for (const { expected, actual } of results) expect(actual).toBe(expected);
  });
});

describe('plan limits hold when requests arrive together', () => {
  test('Free plan: 5 projects', async () => {
    const existing = await count('projects', 3);

    const responses = await times(AT_ONCE, (i) => post('/api/admin/projects', 'startup', { name: `p${i}` }));

    expect(await count('projects', 3)).toBe(5);
    expect(statuses(responses, 201)).toBe(5 - existing);
    expect(statuses(responses, 403)).toBe(AT_ONCE - (5 - existing));
  });

  test('Pro plan: 20 users', async () => {
    await db.query("UPDATE tenants SET plan = 'pro', billing_cycle = 'lifetime' WHERE tenant_id = 3");
    const existing = await count('users', 3);

    const responses = await times(AT_ONCE, (i) =>
      post('/api/admin/employees', 'startup', {
        name: `User ${i}`, email: `user${i}@startupnest.com`, password: 'password123', role: 'employee',
      }));

    expect(await count('users', 3)).toBe(20);
    expect(statuses(responses, 201)).toBe(20 - existing);
  }, 20000);
});

test('one free team cannot be given to two projects at once', async () => {
  const [user] = await db.query(
    "INSERT INTO users (tenant_id, role_id, first_name, last_name, email, password_hash) VALUES (1, 2, 'Free', 'Manager', 'free@techcorp.com', 'x')"
  );
  const [team] = await db.query("INSERT INTO teams (tenant_id, team_name, manager_id) VALUES (1, 'Free team', ?)", [user.insertId]);

  const responses = await times(10, (i) =>
    post('/api/admin/projects', 'techcorp', { name: `t${i}`, team_id: team.insertId }));

  expect(statuses(responses, 201)).toBe(1);
  expect(statuses(responses, 409)).toBe(9);
});

test('creating and finishing work in one company at once causes no deadlock', async () => {
  const [[{ taskIds }]] = await db.query("SELECT JSON_ARRAYAGG(task_id) AS taskIds FROM tasks WHERE name LIKE 'task %'");

  const responses = await times(90, (i) => {
    if (i % 3 === 0) return post('/api/admin/projects', 'techcorp', { name: `mix ${i}` });
    if (i % 3 === 1) return post('/api/admin/tasks', 'techcorp', { project_id: 1, name: `mix ${i}` });
    return db.query("UPDATE tasks SET status = 'completed' WHERE task_id = ?", [taskIds[(i - 2) / 3]])
      .then(() => ({ status: 201 }), (err) => ({ status: err.code }));
  });

  expect([...new Set(responses.map((r) => r.status))]).toEqual([201]);
});

test('a failed creation leaves nothing behind and gives its connection back', async () => {
  const before = await count('projects', 1);

  // More failures than connections: if each one kept its connection, the last request would hang
  const responses = await times(15, () => post('/api/admin/projects', 'techcorp', { name: 'x'.repeat(200) }));

  expect(statuses(responses, 500)).toBe(15);
  expect(await count('projects', 1)).toBe(before);
  expect((await post('/api/admin/projects', 'techcorp', { name: 'after' })).status).toBe(201);
});
