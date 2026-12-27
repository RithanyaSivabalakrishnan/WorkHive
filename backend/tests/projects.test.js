const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

const tokens = {};
beforeAll(async () => {
  for (const role of ['admin', 'manager', 'employee']) tokens[role] = await tokenFor(role);
});
afterAll(() => db.end());

const call = (method, path, role, body) =>
  request(app)[method](path).set('Authorization', `Bearer ${tokens[role]}`).send(body);

async function createProject(changes = {}) {
  const res = await call('post', '/api/admin/projects', 'admin', { name: 'Test project', ...changes });
  return res.body.data.project_id;
}
async function findProject(id, role = 'admin') {
  const res = await call('get', `/api/${role}/projects`, role);
  return res.body.data.find((p) => p.project_id === id);
}
// Adds a task straight to the database: assigned by Meena (2) to Raj (4)
async function addTask(projectId, status = 'pending') {
  const [result] = await db.query(
    "INSERT INTO tasks (project_id, assigned_by, assigned_to, name, status) VALUES (?, 2, 4, 'Test task', ?)",
    [projectId, status]
  );
  return result.insertId;
}

const edit = (changes = {}) => ({
  name: 'Renamed', description: 'New text', type: 'Web', priority: 'high',
  status: 'on_hold', estimated_end_date: '2027-03-31', team_id: null, ...changes,
});

describe('editing a project', () => {
  test('saves every field, and the end date does not shift by a day', async () => {
    const id = await createProject();

    const res = await call('put', `/api/admin/projects/${id}`, 'admin', edit());

    expect(res.status).toBe(200);
    expect(await findProject(id)).toMatchObject({
      name: 'Renamed', description: 'New text', type: 'Web', priority: 'high',
      status: 'on_hold', est_end_date: '2027-03-31',
    });
  });

  test('an empty end date clears it', async () => {
    const id = await createProject({ estimated_end_date: '2027-01-01' });

    await call('put', `/api/admin/projects/${id}`, 'admin', edit({ estimated_end_date: '' }));

    expect((await findProject(id)).est_end_date).toBeNull();
  });

  test.each([
    ['an empty name', { name: ' ' }],
    ['an unknown priority', { priority: 'banana' }],
    ['an unknown status', { status: 'paused' }],
    ['a date that is not a date', { estimated_end_date: 'soon' }],
    ['a date that does not exist', { estimated_end_date: '2027-02-31' }],
    ["another company's team", { team_id: 3 }],
  ])('rejects %s', async (_name, change) => {
    const id = await createProject();

    const res = await call('put', `/api/admin/projects/${id}`, 'admin', edit(change));

    expect(res.status).toBe(400);
    expect((await findProject(id)).name).toBe('Test project');
  });

  // Seed data: team 1 already has projects 1, 2 and 3; team 2 only has a completed one.
  test('can rename a project whose team is busy elsewhere', async () => {
    const res = await call('put', '/api/admin/projects/1', 'admin',
      edit({ name: 'Portal', team_id: 1, status: 'active' }));

    expect(res.status).toBe(200);
  });

  test('cannot move a project to a busy team, or reopen it with one', async () => {
    const id = await createProject();
    const save = (status) =>
      call('put', `/api/admin/projects/${id}`, 'admin', edit({ team_id: 1, status }));

    expect((await save('active')).status).toBe(409);
    expect((await save('completed')).status).toBe(200);
    expect((await save('active')).status).toBe(409);
  });

  test("returns 404 for another company's project", async () => {
    const res = await call('put', '/api/admin/projects/5', 'admin', edit());

    expect(res.status).toBe(404);
  });
});

describe('project progress', () => {
  test('follows the share of completed tasks', async () => {
    const id = await createProject();
    expect((await findProject(id)).progress).toBe(0);

    const taskId = await addTask(id);
    await addTask(id, 'completed');
    await addTask(id);
    expect((await findProject(id)).progress).toBe(33);

    await call('put', `/api/employee/tasks/${taskId}/status`, 'employee', { status: 'completed' });
    expect((await findProject(id)).progress).toBe(67);
  });

  test('is the same for admin and manager', async () => {
    const forAdmin = await findProject(1);
    const forManager = await findProject(1, 'manager');

    expect(forAdmin.progress).toBeGreaterThan(0);
    expect(forManager.progress).toBe(forAdmin.progress);
  });
});

describe('task completion time', () => {
  const completedAt = async (id) => {
    const [[task]] = await db.query('SELECT completed_at FROM tasks WHERE task_id = ?', [id]);
    return task.completed_at;
  };

  test('is saved on completion and cleared when the task is reopened', async () => {
    const id = await addTask(await createProject());
    const setStatus = (status) => call('put', `/api/employee/tasks/${id}/status`, 'employee', { status });

    await setStatus('completed');
    const first = await completedAt(id);
    expect(first).not.toBeNull();

    await db.query("UPDATE tasks SET name = 'Renamed task' WHERE task_id = ?", [id]);
    expect(await completedAt(id)).toEqual(first);

    await setStatus('in_progress');
    expect(await completedAt(id)).toBeNull();
  });
});

describe('task deadline', () => {
  const DAY_OF = '2027-06-30';
  const DAY_AFTER = '2027-07-01';

  test.each([
    ['manager', 'title', 'due_date'],
    ['admin', 'name', 'deadline'],
  ])('%s cannot create a task due after the project ends', async (role, nameField, dateField) => {
    const project_id = await createProject({ estimated_end_date: DAY_OF });
    const create = (date) =>
      call('post', `/api/${role}/tasks`, role, { project_id, [nameField]: 'Task', [dateField]: date });

    expect((await create(DAY_AFTER)).status).toBe(400);
    expect((await create(DAY_OF)).status).toBe(201);
  });

  test('manager cannot move a task past the project end', async () => {
    const project_id = await createProject({ estimated_end_date: DAY_OF });
    const id = await addTask(project_id);

    const res = await call('put', `/api/manager/tasks/${id}`, 'manager', {
      title: 'Task', priority: 'low', status: 'pending', due_date: DAY_AFTER,
    });

    expect(res.status).toBe(400);
  });
});
