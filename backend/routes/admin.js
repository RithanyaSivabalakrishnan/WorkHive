// backend/routes/admin.js
// All routes require: auth + rbac('admin')
// Schema fixes: CONCAT(first_name,' ',last_name), role_id→roles, employee_id in team_members

const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const router = express.Router();
const authMiddleware = require('../middleware/auth');
const { PRIORITIES, STATUSES, PROGRESS_SQL, isRealDate, isAfterProjectEnd } = require('../services/projects');
const { teamInTenant, activeUserInTenant } = require('../services/ownership');
const { withTransaction, lockTenantPlan } = require('../services/transaction');
const PLAN_LIMITS = require('../middleware/planLimits');

// ── GET /api/admin/projects ──────────────────────────────────────────────────
router.get('/projects', async (req, res) => {
try {
const [projects] = await db.query(
`SELECT p.*,
t.team_name, t.team_id AS assigned_team_id,
COUNT(tk.task_id) AS total_tasks,
SUM(tk.status = 'completed') AS completed_tasks,
${PROGRESS_SQL} AS progress
FROM projects p
LEFT JOIN teams t ON p.team_id = t.team_id
LEFT JOIN tasks tk ON p.project_id = tk.project_id
WHERE p.tenant_id = ?
GROUP BY p.project_id
ORDER BY p.created_at DESC`,
[req.user.tenant_id]
);
res.json({ success: true, data: projects });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch projects.' });
}
});

// ── POST /api/admin/projects  ────────────────────────────────────────────────
// Now delegates to sp_create_project stored procedure
router.post('/projects', async (req, res) => {
const { name, description, type, priority, estimated_end_date, team_id } = req.body;
if (!name) return res.status(400).json({ success: false, error: 'Project name is required.' });

try {
  const out = await withTransaction(async (conn) => {
    const plan = await lockTenantPlan(conn, req.user.tenant_id);
    const { projects: maxProjects } = PLAN_LIMITS[plan] || PLAN_LIMITS.free;

    await conn.query(
      'CALL sp_create_project(?, ?, ?, ?, ?, ?, ?, ?, ?, @pid, @err)',
      [
        req.user.tenant_id,
        name,
        description || null,
        type || null,
        priority || 'medium',
        estimated_end_date || null,
        team_id || null,
        req.user.user_id,
        maxProjects,
      ]
    );
    const [[result]] = await conn.query('SELECT @pid AS project_id, @err AS error');
    return result;
  });

  if (out.error) {
    let statusCode = 409;
    if (out.error.includes('limit')) statusCode = 403;
    if (out.error === 'Team not found.') statusCode = 400;
    return res.status(statusCode).json({ success: false, error: out.error });
  }

  res.status(201).json({ success: true, message: 'Project created.', data: { project_id: out.project_id } });
} catch (err) {
  console.error(err);
  res.status(500).json({ success: false, error: 'Failed to create project.' });
}
});

// ── PUT /api/admin/projects/:id ──────────────────────────────────────────────
// Replaces all editable fields, so the caller sends the whole form.
router.put('/projects/:id', async (req, res) => {
  const { description, type, priority, status } = req.body;
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const estEndDate = req.body.estimated_end_date || null;
  const teamId = req.body.team_id || null;
  const reject = (code, error) => res.status(code).json({ success: false, error });

  if (!name) return reject(400, 'Project name is required.');
  if (!PRIORITIES.includes(priority)) return reject(400, 'Choose a valid priority.');
  if (!STATUSES.includes(status)) return reject(400, 'Choose a valid status.');
  if (estEndDate && !isRealDate(estEndDate)) return reject(400, 'Enter a valid end date.');

  try {
    const [[current]] = await db.query(
      'SELECT team_id, status FROM projects WHERE project_id=? AND tenant_id=?',
      [req.params.id, req.user.tenant_id]
    );
    if (!current) return reject(404, 'Project not found.');

    if (teamId) {
      if (!(await teamInTenant(teamId, req.user.tenant_id))) return reject(400, 'Team not found.');

      // A team may take only one open project. Check this when the edit gives the
      // team new work (team changed, or project reopened), not on a simple rename.
      const isOpen = (value) => !['completed', 'cancelled'].includes(value);
      const teamChanged = Number(teamId) !== current.team_id;
      if (isOpen(status) && (teamChanged || !isOpen(current.status))) {
        const [[existing]] = await db.query(
          `SELECT project_id FROM projects
           WHERE team_id=? AND tenant_id=? AND project_id != ?
             AND status NOT IN ('completed','cancelled')`,
          [teamId, req.user.tenant_id, req.params.id]
        );
        if (existing) return reject(409, 'This team is already assigned to another active project.');
      }
    }

    await db.query(
      `UPDATE projects SET name=?, description=?, type=?, priority=?, status=?,
              est_end_date=?, team_id=?
       WHERE project_id=? AND tenant_id=?`,
      [name, description || null, type || null, priority, status, estEndDate,
        teamId, req.params.id, req.user.tenant_id]
    );

    res.json({ success: true, message: 'Project updated.' });
  } catch (err) {
    console.error(err);
    reject(500, 'Failed to update project.');
  }
});

// ── DELETE /api/admin/projects/:id ──────────────────────────────────────────
router.delete('/projects/:id', async (req, res) => {
try {
const [result] = await db.query(
'DELETE FROM projects WHERE project_id=? AND tenant_id=?',
[req.params.id, req.user.tenant_id]
);
if (result.affectedRows === 0) {
return res.status(404).json({ success: false, error: 'Project not found.' });
}
res.json({ success: true, message: 'Project deleted.' });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to delete project.' });
}
});

// ── GET /api/admin/employees ─────────────────────────────────────────────────
router.get('/employees', async (req, res) => {
try {
const [users] = await db.query(
`SELECT u.user_id,
CONCAT(u.first_name, ' ', u.last_name) AS name,
u.email,
r.name AS role,
u.created_at,
u.is_active,
tm.team_id,
t.team_name
FROM users u
JOIN roles r ON u.role_id = r.role_id
LEFT JOIN team_members tm ON u.user_id = tm.employee_id
LEFT JOIN teams t ON tm.team_id = t.team_id
WHERE u.tenant_id = ?
ORDER BY r.role_id, u.first_name`,
[req.user.tenant_id]
);
res.json({ success: true, data: users });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch employees.' });
}
});

// ── POST /api/admin/employees ────────────────────────────────────────────────
router.post('/employees', async (req, res) => {
const { name, email, password, role } = req.body;
if (!name || !email || !password || !role) {
return res.status(400).json({ success: false, error: 'All fields required.' });
}
if (typeof password !== 'string' || password.length < 8) {
return res.status(400).json({ success: false, error: 'Password must be at least 8 characters.' });
}

try {
const [exists] = await db.query('SELECT user_id FROM users WHERE email=?', [email]);
if (exists.length > 0) return res.status(409).json({ success: false, error: 'Email already exists.' });

const nameParts = name.trim().split(' ');
const first_name = nameParts[0] || name;
const last_name = nameParts.slice(1).join(' ') || '';
const roleMap = { admin: 1, manager: 2, employee: 3 };
const role_id = roleMap[role] || 3;
const password_hash = await bcrypt.hash(password, 12);

// The slow hashing is done above, so the company's row is locked only briefly.
const out = await withTransaction(async (conn) => {
const plan = await lockTenantPlan(conn, req.user.tenant_id);
const { users: maxUsers } = PLAN_LIMITS[plan] || PLAN_LIMITS.free;

if (maxUsers !== -1) {
const [[{ userCount }]] = await conn.query(
'SELECT COUNT(*) AS userCount FROM users WHERE tenant_id=?',
[req.user.tenant_id]
);
if (userCount >= maxUsers) {
return { error: `Your ${plan} plan allows a maximum of ${maxUsers} users. Please upgrade to add more.` };
}
}

const [result] = await conn.query(
'INSERT INTO users (tenant_id, role_id, first_name, last_name, email, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
[req.user.tenant_id, role_id, first_name, last_name, email, password_hash]
);
return { user_id: result.insertId };
});
if (out.error) return res.status(403).json({ success: false, error: out.error });

res.status(201).json({ success: true, message: `${role} created.`, data: { user_id: out.user_id } });
} catch (err) {
if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, error: 'Email already exists.' });
console.error(err);
res.status(500).json({ success: false, error: 'Failed to create user.' });
}
});

// ── PATCH /api/admin/employees/:id/status ────────────────────────────────────
// Body: { is_active: true | false }. Keeps the person's work, unlike deleting them.
router.patch('/employees/:id/status', async (req, res) => {
  const { is_active } = req.body;
  if (typeof is_active !== 'boolean') {
    return res.status(400).json({ success: false, error: 'is_active must be true or false.' });
  }
  try {
    const [[user]] = await db.query(
      `SELECT r.name AS role FROM users u JOIN roles r ON u.role_id = r.role_id
       WHERE u.user_id=? AND u.tenant_id=?`,
      [req.params.id, req.user.tenant_id]
    );
    if (!user) return res.status(404).json({ success: false, error: 'Employee not found.' });
    // Without this, the last admin could lock the whole company out
    if (user.role === 'admin') {
      return res.status(403).json({ success: false, error: 'Admins cannot be deactivated.' });
    }

    // Raising token_version keeps old sessions closed even after the person is reactivated
    await db.query(
      'UPDATE users SET is_active=?, token_version=token_version+1 WHERE user_id=? AND tenant_id=?',
      [is_active, req.params.id, req.user.tenant_id]
    );
    res.json({ success: true, message: is_active ? 'Account reactivated.' : 'Account deactivated.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to update the account.' });
  }
});

// ── DELETE /api/admin/employees/:id ─────────────────────────────────────────
router.delete('/employees/:id', async (req, res) => {
const userId = parseInt(req.params.id);
const conn = await db.getConnection();
try {
await conn.beginTransaction();

const [[user]] = await conn.query(
'SELECT user_id, role_id FROM users WHERE user_id=? AND tenant_id=?',
[userId, req.user.tenant_id]
);

if (!user) {
await conn.rollback();
return res.status(404).json({ success: false, error: 'Employee not found.' });
}
if (user.role_id === 1) {
await conn.rollback();
return res.status(403).json({ success: false, error: 'Cannot delete admin users.' });
}

await conn.query('DELETE FROM team_members WHERE employee_id=?', [userId]);
await conn.query('UPDATE tasks SET assigned_to=NULL WHERE assigned_to=?', [userId]);
await conn.query('DELETE FROM queries WHERE employee_id=?', [userId]);
await conn.query('DELETE FROM notifications WHERE user_id=?', [userId]);
await conn.query('DELETE FROM user_performance_metrics WHERE user_id=?', [userId]);
await conn.query('DELETE FROM activity_logs WHERE actor_id=?', [userId]);
await conn.query('DELETE FROM users WHERE user_id=?', [userId]);

await conn.commit();
res.json({ success: true, message: 'Employee permanently deleted.' });

} catch (err) {
await conn.rollback();
// A team or task still points to this person, so MySQL refused the delete
if (err.code === 'ER_ROW_IS_REFERENCED_2') {
return res.status(409).json({
success: false,
error: 'This person manages a team or has created tasks, so they cannot be deleted. Deactivate them instead.',
});
}
console.error('Delete employee error:', err);
res.status(500).json({ success: false, error: 'Failed to delete employee.' });
} finally {
conn.release();
}
});

// ── GET /api/admin/teams ─────────────────────────────────────────────────────
router.get('/teams', async (req, res) => {
try {
const [teams] = await db.query(
`SELECT t.team_id,
t.team_name,
t.team_name AS name,
t.manager_id,
CONCAT(u.first_name, ' ', u.last_name) AS manager_name,
COUNT(tm.employee_id) AS member_count
FROM teams t
LEFT JOIN users u ON t.manager_id = u.user_id
LEFT JOIN team_members tm ON t.team_id = tm.team_id
WHERE t.tenant_id = ?
GROUP BY t.team_id`,
[req.user.tenant_id]
);
res.json({ success: true, data: teams });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch teams.' });
}
});

// POST /api/admin/teams — Create a team
router.post('/teams', async (req, res) => {
const { team_name, manager_id } = req.body;

if (!team_name || !manager_id) {
return res.status(400).json({ success: false, error: 'team_name and manager_id are required.' });
}

try {
if (!(await activeUserInTenant(manager_id, req.user.tenant_id, 'manager'))) {
return res.status(400).json({ success: false, error: 'Manager not found.' });
}

const [existing] = await db.query(
'SELECT team_id FROM teams WHERE tenant_id = ? AND manager_id = ?',
[req.user.tenant_id, parseInt(manager_id)]
);
if (existing.length > 0) {
return res.status(400).json({ success: false, error: 'This manager is already assigned to a team.' });
}

const [result] = await db.query(
'INSERT INTO teams (tenant_id, team_name, manager_id) VALUES (?, ?, ?)',
[req.user.tenant_id, team_name, parseInt(manager_id)]
);
res.status(201).json({
success: true,
message: 'Team created.',
data: { team_id: result.insertId }
});
} catch (err) {
console.error('Create team error:', err);
res.status(500).json({ success: false, error: 'Failed to create team.' });
}
});

// ── DELETE /api/admin/teams/:id ───────────────────────────────────────────────
router.delete('/teams/:id', async (req, res) => {
try {
const [result] = await db.query(
'DELETE FROM teams WHERE team_id = ? AND tenant_id = ?',
[req.params.id, req.user.tenant_id]
);
if (result.affectedRows === 0) {
return res.status(404).json({ success: false, error: 'Team not found.' });
}
res.json({ success: true, message: 'Team deleted.' });
} catch (err) {
console.error('Delete team error:', err);
res.status(500).json({ success: false, error: 'Failed to delete team.' });
}
});

// ── POST /api/admin/teams/:id/members ────────────────────────────────────────
router.post('/teams/:id/members', async (req, res) => {
const { user_id } = req.body;
if (!user_id) return res.status(400).json({ success: false, error: 'user_id is required.' });
try {
if (!(await teamInTenant(req.params.id, req.user.tenant_id))) {
return res.status(404).json({ success: false, error: 'Team not found.' });
}
if (!(await activeUserInTenant(user_id, req.user.tenant_id))) {
return res.status(400).json({ success: false, error: 'User not found.' });
}

await db.query(
'INSERT IGNORE INTO team_members (team_id, employee_id) VALUES (?, ?)',
[req.params.id, user_id]
);
res.json({ success: true, message: 'Member added to team.' });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to add member.' });
}
});

// ── DELETE /api/admin/teams/:id/members/:userId ───────────────────────────────
router.delete('/teams/:id/members/:userId', async (req, res) => {
try {
const [result] = await db.query(
`DELETE tm FROM team_members tm
JOIN teams t ON tm.team_id = t.team_id
WHERE tm.team_id=? AND tm.employee_id=? AND t.tenant_id=?`,
[req.params.id, req.params.userId, req.user.tenant_id]
);
if (result.affectedRows === 0) {
return res.status(404).json({ success: false, error: 'Team member not found.' });
}
res.json({ success: true, message: 'Member removed.' });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to remove member.' });
}
});

// ── POST /api/admin/tasks ─────────────────────────────────────────────────────
// Now delegates to sp_create_task stored procedure
router.post('/tasks', async (req, res) => {
const { project_id, assigned_to, name, description, priority, deadline } = req.body;
if (!project_id || !name) {
  return res.status(400).json({ success: false, error: 'project_id and name are required.' });
}

try {
  if (await isAfterProjectEnd(deadline, project_id, req.user.tenant_id)) {
    return res.status(400).json({ success: false, error: 'Task deadline cannot be after the project deadline.' });
  }

  const out = await withTransaction(async (conn) => {
    await conn.query(
      'CALL sp_create_task(?, ?, ?, ?, ?, ?, ?, ?, @tid, @err)',
      [
        req.user.tenant_id,
        project_id,
        req.user.user_id,
        assigned_to || null,
        name,
        description || null,
        priority || 'medium',
        deadline || null,
      ]
    );
    const [[result]] = await conn.query('SELECT @tid AS task_id, @err AS error');
    return result;
  });

  if (out.error) {
    return res.status(400).json({ success: false, error: out.error });
  }

  res.status(201).json({ success: true, message: 'Task created.', data: { task_id: out.task_id } });
} catch (err) {
  console.error(err);
  res.status(500).json({ success: false, error: 'Failed to create task.' });
}
});

// ── GET /api/admin/insights ───────────────────────────────────────────────────
router.get('/insights', async (req, res) => {
try {
const tid = req.user.tenant_id;
// Counted from the real tables, so the numbers cannot drift away from the data
const [[summary]] = await db.query(
`SELECT pr.*, tk.*, tm.*, us.*
FROM (SELECT COUNT(*) AS total_projects,
             COUNT(IF(status = 'active', 1, NULL)) AS active_projects
      FROM projects WHERE tenant_id = ?) pr
CROSS JOIN (SELECT COUNT(*) AS total_tasks,
                   COUNT(IF(t.status = 'completed', 1, NULL))   AS completed_tasks,
                   COUNT(IF(t.status = 'pending', 1, NULL))     AS pending_tasks,
                   COUNT(IF(t.status = 'in_progress', 1, NULL)) AS inprogress_tasks
            FROM tasks t JOIN projects p ON t.project_id = p.project_id
            WHERE p.tenant_id = ?) tk
CROSS JOIN (SELECT COUNT(*) AS total_teams FROM teams WHERE tenant_id = ?) tm
CROSS JOIN (SELECT COUNT(*) AS total_employees
            FROM users u JOIN roles r ON u.role_id = r.role_id
            WHERE u.tenant_id = ? AND r.name = 'employee' AND u.is_active = 1) us`,
[tid, tid, tid, tid]
);
const [projectStats] = await db.query(
`SELECT status, COUNT(*) AS count FROM projects WHERE tenant_id=? GROUP BY status`, [tid]
);
const [taskStats] = await db.query(
`SELECT t.status, COUNT(*) AS count FROM tasks t
JOIN projects p ON t.project_id = p.project_id
WHERE p.tenant_id=? GROUP BY t.status`, [tid]
);
const [topEmployees] = await db.query(
`SELECT CONCAT(u.first_name, ' ', u.last_name) AS name, COUNT(t.task_id) AS completed
FROM tasks t
JOIN users u ON t.assigned_to = u.user_id
JOIN projects p ON t.project_id = p.project_id
WHERE p.tenant_id=? AND t.status='completed'
GROUP BY u.user_id ORDER BY completed DESC LIMIT 5`, [tid]
);
res.json({ success: true, data: { summary, projectStats, taskStats, topEmployees } });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch insights.' });
}
});

// GET /api/admin/subscription
router.get('/subscription', authMiddleware, async (req, res) => {
try {
const tenant_id = req.user.tenant_id;
console.log('Billing fetch for tenant_id:', tenant_id);

const [[tenantData]] = await db.query(
`SELECT t.plan, t.name AS org_name,
s.plan_type, s.subscription_plan, s.subscription_status,
s.current_period_start, s.current_period_end, s.is_active
FROM tenants t
LEFT JOIN subscriptions s ON t.tenant_id = s.tenant_id
WHERE t.tenant_id = ?`,
[tenant_id]
);

const [billing] = await db.query(
`SELECT id, billing_period, period_start, period_end, base_charge, usage_charge,
storage_gb, api_calls_used, total_due, status
FROM billing_summary
WHERE tenant_id = ?
ORDER BY period_start DESC, id DESC
LIMIT 12`,
[tenant_id]
);

const planKey = (tenantData?.subscription_plan ?? tenantData?.plan_type ?? tenantData?.plan ?? '').toLowerCase();
const limits = PLAN_LIMITS[planKey] ?? { users: -1, projects: -1 };

return res.json({
success: true,
data: {
plan: tenantData?.subscription_plan ?? tenantData?.plan_type ?? tenantData?.plan,
subscriptionend: tenantData?.current_period_end,
is_active: tenantData?.is_active,
status: tenantData?.subscription_status,
limits,
billingHistory: billing,
}
});

} catch (err) {
console.error('Subscription route error:', err);
return res.status(500).json({ success: false, error: 'Failed to load subscription data.' });
}
});

// ── PUT /api/admin/subscription ──────────────────────────────────────────────
router.put('/subscription', async (req, res) => {
const { plan, billing_cycle } = req.body;
const cycle = billing_cycle || 'monthly';

if (!['free', 'pro', 'ultra', 'enterprise'].includes(plan)) {
return res.status(400).json({ success: false, error: 'Invalid plan.' });
}
try {
await db.query('UPDATE tenants SET plan=? WHERE tenant_id=?', [plan, req.user.tenant_id]);

const PLAN_CHARGES = {
monthly: { free: 0, pro: 299, ultra: 499, enterprise: 999 },
annual: { free: 0, pro: 2999, ultra: 5099, enterprise: 10099 },
lifetime: { free: 0, pro: 4999, ultra: 14999, enterprise: 23999 }
};

const period = new Date().toISOString().slice(0, 7);
const [[existing]] = await db.query(
`SELECT id FROM billing_summary WHERE tenant_id = ? AND billing_period = ?`,
[req.user.tenant_id, period]
);

if (!existing) {
const base_charge = PLAN_CHARGES[cycle]?.[plan] ?? 0;

let interval = '1 MONTH';
if (cycle === 'annual') interval = '1 YEAR';
if (cycle === 'lifetime') interval = '99 YEAR';

await db.query(`
INSERT INTO billing_summary
(tenant_id, billing_period, period_start, period_end, base_charge, usage_charge, storage_gb, api_calls_used, total_due, status)
VALUES (?, ?, CURRENT_TIMESTAMP, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${interval}), ?, 0, 0, 0, ?, 'pending')`,
[req.user.tenant_id, period, base_charge.toFixed(2), base_charge.toFixed(2)]
);
}

res.json({ success: true, message: `Plan updated to ${plan} (${cycle}).` });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to update plan.' });
}
});

router.patch('/billing/:id/pay', async (req, res) => {
try {
const tenant_id = req.user.tenant_id;
const billing_id = req.params.id;

const [[bill]] = await db.query(
`SELECT id, status FROM billing_summary WHERE id = ? AND tenant_id = ?`,
[billing_id, tenant_id]
);

if (!bill) return res.status(404).json({ success: false, error: 'Bill not found.' });
if (bill.status === 'paid') return res.status(400).json({ success: false, error: 'Already paid.' });

await db.query(
`UPDATE billing_summary SET status = 'paid' WHERE id = ? AND tenant_id = ?`,
[billing_id, tenant_id]
);

res.json({ success: true, message: 'Payment recorded.' });
} catch (err) {
console.error('Pay bill error:', err);
res.status(500).json({ success: false, error: 'Failed to process payment.' });
}
});

// ── GET /api/admin/employees/attendance ──────────────────────────────────────
router.get('/employees/attendance', async (req, res) => {
try {
const period = req.query.period || 'today';
let dateFilter = 'a.date = CURDATE()';
if (period === '7days') dateFilter = 'a.date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND a.date <= CURDATE()';
if (period === '30days') dateFilter = 'a.date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) AND a.date <= CURDATE()';

const [roster] = await db.query(
`SELECT u.user_id, CONCAT(u.first_name, ' ', u.last_name) AS name, u.email, 
r.name AS role,
t.team_name AS team,
a.date, a.clock_in, a.clock_out, a.status
FROM users u
JOIN roles r ON u.role_id = r.role_id
LEFT JOIN team_members tm ON u.user_id = tm.employee_id
LEFT JOIN teams t ON tm.team_id = t.team_id
LEFT JOIN attendance a ON u.user_id = a.user_id AND ${dateFilter}
WHERE u.tenant_id = ?
ORDER BY a.date DESC, u.role_id ASC, u.first_name ASC`,
[req.user.tenant_id]
);
res.json({ success: true, data: roster });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch organization attendance.' });
}
});

// ── GET /api/admin/attendance/today ────────────────────────────────────────
router.get('/attendance/today', async (req, res) => {
try {
const [[attendance]] = await db.query(
`SELECT * FROM attendance WHERE user_id=? AND date=CURDATE()`,
[req.user.user_id]
);
res.json({ success: true, data: attendance || null });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to fetch attendance.' });
}
});

// ── GET /api/admin/attendance/history ──────────────────────────────────────
router.get('/attendance/history', async (req, res) => {
try {
const [history] = await db.query(
`SELECT date, clock_in, clock_out, status FROM attendance WHERE user_id=? ORDER BY date DESC LIMIT 7`,
[req.user.user_id]
);
res.json({ success: true, data: history });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to fetch history.' });
}
});

// ── POST /api/admin/attendance/check-in ────────────────────────────────────
router.post('/attendance/check-in', async (req, res) => {
try {
const [[existing]] = await db.query(
`SELECT clock_in FROM attendance WHERE user_id=? AND date=CURDATE()`,
[req.user.user_id]
);
if (existing) return res.status(400).json({ success: false, error: 'Already checked in today.' });

await db.query(
`INSERT INTO attendance (user_id, tenant_id, date, clock_in, status)
VALUES (?, ?, CURDATE(), NOW(), 'present')`,
[req.user.user_id, req.user.tenant_id]
);
res.json({ success: true, message: 'Checked in successfully.' });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to check in.' });
}
});

// ── PUT /api/admin/attendance/check-out ────────────────────────────────────
router.put('/attendance/check-out', async (req, res) => {
try {
const [[attendance]] = await db.query(
`SELECT clock_in, clock_out FROM attendance WHERE user_id=? AND date=CURDATE()`,
[req.user.user_id]
);
if (!attendance) return res.status(400).json({ success: false, error: 'No check-in record found for today.' });
if (attendance.clock_out) return res.status(400).json({ success: false, error: 'Already checked out today.' });

await db.query(
`UPDATE attendance SET clock_out=NOW() WHERE user_id=? AND date=CURDATE()`,
[req.user.user_id]
);
res.json({ success: true, message: 'Checked out successfully.' });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to check out.' });
}
});

// ── DELETE /api/admin/attendance/today ─────────────────────────────────────
router.delete('/attendance/today', async (req, res) => {
try {
const [result] = await db.query(
`DELETE FROM attendance WHERE user_id=? AND date=CURDATE() AND clock_out IS NULL`,
[req.user.user_id]
);
if (result.affectedRows === 0) return res.status(400).json({ success: false, error: 'Cannot undo.' });
res.json({ success: true, message: 'Check-in undone.' });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to undo check-in.' });
}
});

// ── PUT /api/admin/attendance/undo-check-out ───────────────────────────────
router.put('/attendance/undo-check-out', async (req, res) => {
try {
const [result] = await db.query(
`UPDATE attendance SET clock_out=NULL WHERE user_id=? AND date=CURDATE()`,
[req.user.user_id]
);
if (result.affectedRows === 0) return res.status(400).json({ success: false, error: 'Cannot undo check-out.' });
res.json({ success: true, message: 'Checkout undone.' });
} catch (err) {
res.status(500).json({ success: false, error: 'Failed to undo check-out.' });
}
});

// ── GET /api/admin/tasks ─────────────────────────────────────────────────────
router.get('/tasks', async (req, res) => {
try {
const [tasks] = await db.query(
`SELECT t.*, p.name as project_name
FROM tasks t
JOIN projects p ON t.project_id = p.project_id
WHERE p.tenant_id = ?`,
[req.user.tenant_id]
);
res.json({ success: true, data: tasks });
} catch (err) {
console.error(err);
res.status(500).json({ success: false, error: 'Failed to fetch tasks.' });
}
});

module.exports = router;
