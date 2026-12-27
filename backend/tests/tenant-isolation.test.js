// Users of TechCorp (company 1) try to reach Innovatech's data (company 2).
// Every attempt must be refused, and Innovatech's data must stay exactly the same.
const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

// From database/seed.sql
const OURS = { project: 1, team: 2, employee: 4 };
const THEIRS = { project: 5, team: 3, manager: 10, employee: 12, task: 13 };

const tokens = {};
let theirMessage;
let theirBill;
let ourFreeManager;

beforeAll(async () => {
  for (const role of ['admin', 'manager', 'employee']) tokens[role] = await tokenFor(role);

  const [message] = await db.query(
    "INSERT INTO team_messages (team_id, sender_id, message) VALUES (?, ?, 'innovatech secret')",
    [THEIRS.team, THEIRS.employee]
  );
  theirMessage = message.insertId;
  const [[bill]] = await db.query("SELECT id FROM billing_summary WHERE tenant_id = 2 LIMIT 1");
  theirBill = bill.id;
  const [manager] = await db.query(
    "INSERT INTO users (tenant_id, role_id, first_name, last_name, email, password_hash) VALUES (1, 2, 'New', 'Manager', 'new.manager@techcorp.com', 'x')"
  );
  ourFreeManager = manager.insertId;
});
afterAll(() => db.end());

const call = (role, method, path, body) =>
  request(app)[method](`/api${path}`).set('Authorization', `Bearer ${tokens[role]}`).send(body);

// Everything Innovatech owns, as text, so any change at all is noticed
async function theirData() {
  const queries = [
    'SELECT * FROM users WHERE tenant_id = 2 ORDER BY user_id',
    'SELECT * FROM teams WHERE tenant_id = 2 ORDER BY team_id',
    'SELECT m.* FROM team_members m JOIN teams t USING (team_id) WHERE t.tenant_id = 2 ORDER BY team_id, employee_id',
    'SELECT * FROM projects WHERE tenant_id = 2 ORDER BY project_id',
    'SELECT k.* FROM tasks k JOIN projects p USING (project_id) WHERE p.tenant_id = 2 ORDER BY task_id',
    'SELECT n.* FROM notifications n JOIN users u USING (user_id) WHERE u.tenant_id = 2 ORDER BY n.id',
    'SELECT m.* FROM team_messages m JOIN teams t USING (team_id) WHERE t.tenant_id = 2 ORDER BY message_id',
    'SELECT * FROM billing_summary WHERE tenant_id = 2 ORDER BY id',
    'SELECT * FROM analytics_summary WHERE tenant_id = 2',
  ];
  const results = await Promise.all(queries.map((sql) => db.query(sql)));
  return JSON.stringify(results.map(([rows]) => rows));
}

describe("another company's data cannot be changed", () => {
  // [what is tried, role, method, path, body, expected status]
  // Rule: an ID in the address gives 404, an ID inside the body gives 400.
  test.each([
    ['edit a project', 'admin', 'put', () => `/admin/projects/${THEIRS.project}`, () => ({ name: 'x', priority: 'low', status: 'active' }), 404],
    ['delete a project', 'admin', 'delete', () => `/admin/projects/${THEIRS.project}`, () => ({}), 404],
    ['give our project their team', 'admin', 'post', () => '/admin/projects', () => ({ name: 'x', team_id: THEIRS.team }), 400],
    ['delete an employee', 'admin', 'delete', () => `/admin/employees/${THEIRS.employee}`, () => ({}), 404],
    ['delete a team', 'admin', 'delete', () => `/admin/teams/${THEIRS.team}`, () => ({}), 404],
    ['create a team under their manager', 'admin', 'post', () => '/admin/teams', () => ({ team_name: 'x', manager_id: THEIRS.manager }), 400],
    ['add our employee to their team', 'admin', 'post', () => `/admin/teams/${THEIRS.team}/members`, () => ({ user_id: OURS.employee }), 404],
    ['add their employee to our team', 'admin', 'post', () => `/admin/teams/${OURS.team}/members`, () => ({ user_id: THEIRS.employee }), 400],
    ['remove a member from their team', 'admin', 'delete', () => `/admin/teams/${THEIRS.team}/members/${THEIRS.employee}`, () => ({}), 404],
    ['create a task in their project (admin)', 'admin', 'post', () => '/admin/tasks', () => ({ project_id: THEIRS.project, name: 'x' }), 400],
    ['assign a new task to their employee', 'admin', 'post', () => '/admin/tasks', () => ({ project_id: OURS.project, name: 'x', assigned_to: THEIRS.employee }), 400],
    ['pay a bill', 'admin', 'patch', () => `/admin/billing/${theirBill}/pay`, () => ({}), 404],
    ['create a task in their project (manager)', 'manager', 'post', () => '/manager/tasks', () => ({ project_id: THEIRS.project, title: 'x' }), 400],
    ['edit a task', 'manager', 'put', () => `/manager/tasks/${THEIRS.task}`, () => ({ title: 'x', priority: 'low', status: 'pending' }), 404],
    ['delete a task', 'manager', 'delete', () => `/manager/tasks/${THEIRS.task}`, () => ({}), 404],
    ['assign their task to our employee', 'manager', 'put', () => `/manager/tasks/${THEIRS.task}/assign`, () => ({ user_id: OURS.employee }), 404],
    ['change a task status', 'employee', 'put', () => `/employee/tasks/${THEIRS.task}/status`, () => ({ status: 'completed' }), 404],
    ['delete a chat message', 'employee', 'delete', () => `/employee/chat/${theirMessage}`, () => ({}), 404],
    ['reply to a chat message', 'employee', 'post', () => '/employee/chat', () => ({ message: 'hi', reply_to_id: theirMessage }), 400],
  ])('%s', async (_name, role, method, path, body, expected) => {
    const before = await theirData();

    const res = await call(role, method, path(), body());

    expect(res.status).toBe(expected);
    expect(JSON.stringify(res.body)).not.toMatch(/innovatech/i);
    expect(await theirData()).toBe(before);
  });
});

test("assigning another company's task does not reveal its name to our employee", async () => {
  await call('manager', 'put', `/manager/tasks/${THEIRS.task}/assign`, { user_id: OURS.employee });

  const [[task]] = await db.query('SELECT name FROM tasks WHERE task_id = ?', [THEIRS.task]);
  const inbox = await call('employee', 'get', '/notifications');
  expect(JSON.stringify(inbox.body)).not.toContain(task.name);
});

test("a wrong ID and another company's ID get the same answer", async () => {
  const theirs = await call('admin', 'post', `/admin/teams/${THEIRS.team}/members`, { user_id: OURS.employee });
  const missing = await call('admin', 'post', '/admin/teams/999999/members', { user_id: OURS.employee });

  expect(theirs.status).toBe(missing.status);
  expect(theirs.body).toEqual(missing.body);
});

describe("another company's data cannot be read", () => {
  test.each([
    ['admin', '/admin/projects'], ['admin', '/admin/employees'], ['admin', '/admin/teams'],
    ['admin', '/admin/tasks'], ['admin', '/admin/employees/attendance?period=30days'],
    ['manager', '/manager/projects'], ['manager', '/manager/tasks'], ['manager', '/manager/team'],
    ['manager', '/manager/queries'], ['manager', '/manager/team/attendance?period=30days'],
    ['manager', `/manager/team/employee/${THEIRS.employee}/tasks`],
    ['employee', '/employee/tasks'], ['employee', '/employee/team'], ['employee', '/employee/chat'],
  ])('%s GET %s', async (role, path) => {
    const res = await call(role, 'get', path);

    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/innovatech/i);
    expect(text).not.toMatch(/"tenant_id":[^1]/);
    const [theirTasks] = await db.query(
      'SELECT k.name FROM tasks k JOIN projects p USING (project_id) WHERE p.tenant_id = 2'
    );
    for (const { name } of theirTasks) expect(text).not.toContain(name);
  });

  test.each([
    ['a task', () => `/employee/tasks/${THEIRS.task}`, 404],
    ["a colleague's task list", () => `/employee/team/colleague/${THEIRS.employee}/tasks`, 403],
    ['message read receipts', () => `/employee/chat/${theirMessage}/info`, 403],
  ])('employee cannot open %s', async (_name, path, expected) => {
    expect((await call('employee', 'get', path())).status).toBe(expected);
  });
});

// Without these, a route that refuses everything would also pass the tests above.
describe('the same actions still work inside our own company', () => {
  test('create a team, then add and remove a member', async () => {
    const team = await call('admin', 'post', '/admin/teams', { team_name: 'New team', manager_id: ourFreeManager });
    expect(team.status).toBe(201);
    const path = `/admin/teams/${team.body.data.team_id}/members`;

    expect((await call('admin', 'post', path, { user_id: OURS.employee })).status).toBe(200);
    expect((await call('admin', 'delete', `${path}/${OURS.employee}`)).status).toBe(200);
    expect((await call('admin', 'delete', `${path}/${OURS.employee}`)).status).toBe(404);

    const project = await call('admin', 'post', '/admin/projects', { name: 'With team', team_id: team.body.data.team_id });
    expect(project.status).toBe(201);
  });

  test('a team needs a manager, not an employee', async () => {
    const res = await call('admin', 'post', '/admin/teams', { team_name: 'x', manager_id: OURS.employee });
    expect(res.status).toBe(400);
  });

  test('admin and manager create, assign, edit and delete tasks', async () => {
    const byAdmin = await call('admin', 'post', '/admin/tasks', { project_id: OURS.project, name: 'A', assigned_to: OURS.employee });
    expect(byAdmin.status).toBe(201);

    const byManager = await call('manager', 'post', '/manager/tasks', { project_id: OURS.project, title: 'B' });
    expect(byManager.status).toBe(201);
    const path = `/manager/tasks/${byManager.body.data.task_id}`;
    expect((await call('manager', 'put', `${path}/assign`, { user_id: OURS.employee })).status).toBe(200);
    expect((await call('manager', 'put', path, { title: 'B2', priority: 'low', status: 'pending' })).status).toBe(200);
    expect((await call('manager', 'delete', path)).status).toBe(200);
  });
});

test('replies quote a teammate, but never a deleted message', async () => {
  const first = await call('employee', 'post', '/employee/chat', { message: 'original text' });
  const id = first.body.data.message_id;
  const reply = await call('employee', 'post', '/employee/chat', { message: 'my reply', reply_to_id: id });
  expect(reply.body.data.reply_to_message).toBe('original text');

  await call('employee', 'delete', `/employee/chat/${id}?type=everyone`);

  const chat = await call('employee', 'get', '/employee/chat');
  expect(chat.body.data.at(-1).message).toBe('my reply');
  expect(JSON.stringify(chat.body)).not.toContain('original text');
});
