const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

let token;
beforeAll(async () => {
  token = await tokenFor('admin');
});
afterAll(() => db.end());

const call = (method, path, body) =>
  request(app)[method](`/api/admin${path}`).set('Authorization', `Bearer ${token}`).send(body);
const totals = async () => (await call('get', '/insights')).body.data.summary;

// Its own company, so the numbers do not depend on which test files ran before
async function newCompany(name) {
  const email = `admin@${name}.example`;
  const res = await request(app).post('/api/auth/register').send({
    org_name: name, admin_name: 'Only Me', admin_email: email, admin_password: 'password123',
  });
  const session = await request(app).post('/api/auth/login').send({ email, password: 'password123' });
  const insights = () => request(app).get('/api/admin/insights')
    .set('Authorization', `Bearer ${session.body.data.token}`);
  return { ...res.body.data, totals: async () => (await insights()).body.data.summary };
}

test('are zeros, not blanks, for a new company', async () => {
  const company = await newCompany('empty');

  expect(Object.values(await company.totals())).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
});

test("count each kind of record, and only this company's", async () => {
  const company = await newCompany('counted');
  const { tenant_id, user_id } = company;
  const insert = async (sql, values) => (await db.query(sql, [values]))[0].insertId;
  const projects = 'INSERT INTO projects (tenant_id, name, status) VALUES ?';
  const active = await insert(projects, [[tenant_id, 'A', 'active']]);
  const onHold = await insert(projects, [[tenant_id, 'B', 'on_hold']]);
  await insert('INSERT INTO tasks (project_id, assigned_by, name, status) VALUES ?', [
    ...['completed', 'completed', 'completed', 'pending'].map((status) => [active, user_id, 't', status]),
    ...['in_progress', 'in_progress'].map((status) => [onHold, user_id, 't', status]),
  ]);
  await insert('INSERT INTO teams (tenant_id, team_name, manager_id) VALUES ?', [[tenant_id, 'T', user_id]]);

  expect(await company.totals()).toEqual({
    total_projects: 2, active_projects: 1,
    total_tasks: 6, completed_tasks: 3, pending_tasks: 1, inprogress_tasks: 2,
    total_teams: 1, total_employees: 0,
  });
});

test('go back to where they were after a project with tasks is deleted', async () => {
  const before = await totals();
  const project = await call('post', '/projects', { name: 'Short-lived' });
  const project_id = project.body.data.project_id;
  for (let i = 0; i < 3; i++) await call('post', '/tasks', { project_id, name: `task ${i}` });
  expect(await totals()).toMatchObject({
    total_projects: before.total_projects + 1,
    total_tasks: before.total_tasks + 3,
    pending_tasks: before.pending_tasks + 3,
  });

  await call('delete', `/projects/${project_id}`);

  expect(await totals()).toEqual(before);
});

test('follow a project that is put on hold', async () => {
  const before = await totals();
  await db.query("UPDATE projects SET status = 'on_hold' WHERE project_id = 1");

  expect((await totals()).active_projects).toBe(before.active_projects - 1);

  await db.query("UPDATE projects SET status = 'active' WHERE project_id = 1");
});

test('follow new, deactivated and deleted staff, and new teams', async () => {
  const before = await totals();
  const person = await call('post', '/employees', {
    name: 'Count Me', email: 'count@techcorp.com', password: 'password123', role: 'employee',
  });
  const id = person.body.data.user_id;
  expect((await totals()).total_employees).toBe(before.total_employees + 1);

  await call('patch', `/employees/${id}/status`, { is_active: false });
  expect((await totals()).total_employees).toBe(before.total_employees);

  await call('delete', `/employees/${id}`);
  const manager = await call('post', '/employees', {
    name: 'New Lead', email: 'lead@techcorp.com', password: 'password123', role: 'manager',
  });
  await call('post', '/teams', { team_name: 'Third team', manager_id: manager.body.data.user_id });
  expect(await totals()).toMatchObject({
    total_teams: before.total_teams + 1,
    total_employees: before.total_employees,
  });
});

test('the activity log names the person who created a project', async () => {
  const project = await call('post', '/projects', { name: 'Who made this?' });

  const [[log]] = await db.query(
    "SELECT actor_id, action FROM activity_logs WHERE entity_type = 'project' AND entity_id = ?",
    [project.body.data.project_id]
  );
  expect(log).toEqual({ action: 'CREATE', actor_id: 1 });
  // Innovatech's admin is user 8 but company 2, so the two cannot be mixed up
  const kavya = await request(app).post('/api/auth/login').send({ email: 'kavya@innovatech.com', password: 'password123' });
  const theirs = await request(app).post('/api/admin/projects')
    .set('Authorization', `Bearer ${kavya.body.data.token}`).send({ name: 'Theirs' });
  const [[theirLog]] = await db.query(
    "SELECT actor_id FROM activity_logs WHERE entity_type = 'project' AND entity_id = ?",
    [theirs.body.data.project_id]
  );
  expect(theirLog.actor_id).toBe(kavya.body.data.user.user_id);
});
