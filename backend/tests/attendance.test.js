const db = require('../db');
const { closePastDays } = require('../services/attendance');
const { app, request, tokenFor } = require('./helpers');

const IDS = { admin: 1, manager: 2, employee: 4 };
const ROLES = Object.keys(IDS);
const tokens = {};

beforeAll(async () => {
  for (const role of ROLES) tokens[role] = await tokenFor(role);
});
beforeEach(() => db.query('DELETE FROM attendance WHERE date >= CURDATE() - INTERVAL 40 DAY'));
afterAll(() => db.end());

const call = (role, method, path) =>
  request(app)[method](`/api/${role}${path}`).set('Authorization', `Bearer ${tokens[role]}`);
const addDay = (userId, daysAgo, tenantId = 1) => db.query(
  `INSERT INTO attendance (user_id, tenant_id, date, clock_in, clock_out)
   VALUES (?, ?, CURDATE() - INTERVAL ? DAY, NOW() - INTERVAL ? DAY, NOW() - INTERVAL ? DAY)`,
  [userId, tenantId, daysAgo, daysAgo, daysAgo]
);

// The rules are the same for everyone, so every test here runs once per role
describe.each(ROLES)("%s's own attendance", (role) => {
  const today = async () => (await call(role, 'get', '/attendance/today')).body.data;
  const checkIn = () => call(role, 'post', '/attendance/check-in');
  const checkOut = () => call(role, 'put', '/attendance/check-out');
  const undoCheckIn = () => call(role, 'delete', '/attendance/today');
  const undoCheckOut = () => call(role, 'put', '/attendance/undo-check-out');

  test('a normal day: check in, then check out', async () => {
    expect(await today()).toBeNull();

    expect((await checkIn()).status).toBe(200);
    expect(await today()).toMatchObject({
      user_id: IDS[role], tenant_id: 1, status: 'present', clock_in: expect.any(String), clock_out: null,
    });

    expect((await checkOut()).status).toBe(200);
    expect((await today()).clock_out).toEqual(expect.any(String));
  });

  test('cannot check in twice, check out twice, or check out first', async () => {
    const early = await checkOut();
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/no check-in/i);

    await checkIn();
    const again = await checkIn();
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('Already checked in today.');

    await checkOut();
    const late = await checkOut();
    expect(late.status).toBe(400);
    expect(late.body.error).toBe('Already checked out today.');
  });

  test('a double-click on Check In saves one record and gives a clear message', async () => {
    const results = await Promise.all([checkIn(), checkIn(), checkIn()]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    for (const r of results.filter((x) => x.status === 400)) {
      expect(r.body.error).toBe('Already checked in today.');
    }
  });

  test('a check-in can be undone, but not after checking out', async () => {
    expect((await undoCheckIn()).status).toBe(400);

    await checkIn();
    expect((await undoCheckIn()).status).toBe(200);
    expect(await today()).toBeNull();

    await checkIn();
    await checkOut();
    expect((await undoCheckIn()).status).toBe(400);
  });

  test('a check-out can be undone', async () => {
    expect((await undoCheckOut()).status).toBe(400);

    await checkIn();
    await checkOut();
    expect((await undoCheckOut()).status).toBe(200);
    expect((await today()).clock_out).toBeNull();
  });

  test('history shows the last 7 records, newest first, and only their own', async () => {
    for (let day = 1; day <= 9; day++) await addDay(IDS[role], day);
    await addDay(5, 1); // Priya

    const { data } = (await call(role, 'get', '/attendance/history')).body;

    expect(data).toHaveLength(7);
    expect(Object.keys(data[0]).sort()).toEqual(['clock_in', 'clock_out', 'date', 'status']);
    const dates = data.map((d) => d.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe('looking at other people', () => {
  const rows = async (role, path, period) =>
    (await call(role, 'get', `${path}?period=${period}`)).body.data;
  const daysOf = (data, userId) => data.filter((r) => r.user_id === userId && r.date).length;

  beforeEach(async () => {
    for (const daysAgo of [0, 5, 20]) await addDay(IDS.employee, daysAgo);
  });

  test.each([
    ['admin', '/employees/attendance'],
    ['manager', '/team/attendance'],
  ])('%s can choose today, 7 days or 30 days', async (role, path) => {
    expect(daysOf(await rows(role, path, 'today'), IDS.employee)).toBe(1);
    expect(daysOf(await rows(role, path, '7days'), IDS.employee)).toBe(2);
    expect(daysOf(await rows(role, path, '30days'), IDS.employee)).toBe(3);
    expect(daysOf(await rows(role, path, 'nonsense'), IDS.employee)).toBe(1);
  });

  test('people without a record are listed too', async () => {
    const data = await rows('admin', '/employees/attendance', 'today');
    const priya = data.find((r) => r.user_id === 5);

    expect(priya).toEqual({
      user_id: 5, name: 'Priya Nair', email: 'priya@techcorp.com', role: 'employee', team: 'Alpha Dev Team',
      date: null, clock_in: null, clock_out: null, status: null,
    });
  });

  test('a manager sees only their team, an employee sees neither list', async () => {
    const [[{ outside }]] = await db.query(
      `SELECT MIN(user_id) AS outside FROM users
       WHERE tenant_id = 1 AND role_id = 3 AND user_id NOT IN (SELECT employee_id FROM team_members WHERE team_id = 1)`
    );
    const team = await rows('manager', '/team/attendance', 'today');
    expect(team.some((r) => r.user_id === IDS.employee)).toBe(true);
    expect(team.some((r) => r.user_id === outside)).toBe(false);

    expect((await call('employee', 'get', '/employees/attendance')).status).toBe(404);
    expect((await call('employee', 'get', '/team/attendance')).status).toBe(404);
  });
});

test('the nightly job closes past days that are still open, and leaves today alone', async () => {
  const open = (userId, daysAgo) => db.query(
    'INSERT INTO attendance (user_id, tenant_id, date, clock_in) VALUES (?, 1, CURDATE() - INTERVAL ? DAY, NOW() - INTERVAL ? DAY)',
    [userId, daysAgo, daysAgo]
  );
  await open(IDS.employee, 0);
  await open(IDS.employee, 1);
  await open(IDS.employee, 3); // the server was off that night
  await addDay(IDS.manager, 1); // already checked out
  const days = async () => (await db.query(
    `SELECT user_id, DATEDIFF(CURDATE(), date) AS days_ago, DATEDIFF(clock_out, date) AS days_open,
            DATE_FORMAT(clock_out, '%H:%i:%s') AS time
     FROM attendance WHERE date >= CURDATE() - INTERVAL 5 DAY ORDER BY user_id, date`
  ))[0];
  const [managerDay] = await days();

  expect(await closePastDays()).toBe(2);

  expect(await days()).toEqual([
    managerDay,
    { user_id: IDS.employee, days_ago: 3, days_open: 0, time: '23:59:59' },
    { user_id: IDS.employee, days_ago: 1, days_open: 0, time: '23:59:59' },
    { user_id: IDS.employee, days_ago: 0, days_open: null, time: null },
  ]);
  expect(await closePastDays()).toBe(0); // safe to run again
});
