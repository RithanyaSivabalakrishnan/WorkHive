// backend/routes/owner.js
// Owner of the WorkHive platform — sees ALL companies, so it needs its own login.
// The owner belongs to no company: the account is in .env, not in the users table.
const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const db      = require('../db');
const auth    = require('../middleware/auth');
const rbac    = require('../middleware/rbac');
const { ownerLoginLimits } = require('../middleware/rateLimit');
const { listUnpaidBills, markBillPaid } = require('../services/billing');
const router  = express.Router();
const { PROGRESS_SQL } = require('../services/projects');

// POST /api/owner/login — the only owner route open without a token
router.post('/login', ownerLoginLimits, async (req, res) => {
  const { OWNER_EMAIL, OWNER_PASSWORD_HASH } = process.env;
  if (!OWNER_EMAIL || !OWNER_PASSWORD_HASH) {
    return res.status(503).json({ success: false, error: 'The owner account is not set up.' });
  }

  const text = (value) => (typeof value === 'string' ? value : '');
  const email = text(req.body?.email).trim().toLowerCase();
  try {
    // Always check the password, so a wrong email does not answer faster than a wrong password.
    const passwordMatches = await bcrypt.compare(text(req.body?.password), OWNER_PASSWORD_HASH);
    if (email !== OWNER_EMAIL.trim().toLowerCase() || !passwordMatches) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    const token = jwt.sign({ role: 'owner' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    res.json({ success: true, data: { token } });
  } catch (err) {
    console.error('Owner login error:', err);
    res.status(500).json({ success: false, error: 'Login failed.' });
  }
});

// Every route below this line needs an owner token.
router.use(auth, rbac('owner'));

// GET /api/owner/organisations — all companies with their members and projects
router.get('/organisations', async (req, res) => {
  try {
    const [orgs] = await db.query(
      `SELECT
         t.tenant_id,
         t.name AS org_name,
         t.plan,
         t.created_at,
         COUNT(DISTINCT u.user_id)    AS total_users,
         COUNT(DISTINCT p.project_id) AS total_projects,
         COUNT(DISTINCT tk.task_id)   AS total_tasks,
         COUNT(DISTINCT tm.team_id)   AS total_teams,
         t.billing_cycle,
         t.subscription_end,
         (SELECT COALESCE(SUM(b.total_due), 0) FROM billing_summary b
          WHERE b.tenant_id = t.tenant_id AND b.status = 'paid') AS total_paid
       FROM tenants t
       LEFT JOIN users u
              ON u.tenant_id = t.tenant_id
       LEFT JOIN projects p
              ON p.tenant_id = t.tenant_id
       LEFT JOIN tasks tk
              ON tk.project_id = p.project_id
       LEFT JOIN teams tm
              ON tm.tenant_id = t.tenant_id
       GROUP BY t.tenant_id
       ORDER BY t.created_at DESC`
    );

    const [members] = await db.query(
      `SELECT u.tenant_id, u.user_id,
              CONCAT(u.first_name,' ',u.last_name) AS name,
              u.email, r.name AS role, u.created_at
       FROM users u
       JOIN roles r ON u.role_id = r.role_id
       ORDER BY u.tenant_id, r.role_id`
    );

    const [projects] = await db.query(
      `SELECT p.project_id, p.tenant_id, p.name, p.type, p.priority, p.status,
              ${PROGRESS_SQL} AS progress, p.created_at
       FROM projects p ORDER BY p.tenant_id, p.created_at DESC`
    );

    res.json({ success: true, data: { orgs, members, projects } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to fetch organisations.' });
  }
});

// GET /api/owner/bills — bills waiting for payment, oldest first
router.get('/bills', async (req, res) => {
  try {
    res.json({ success: true, data: await listUnpaidBills() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to fetch bills.' });
  }
});

// POST /api/owner/bills/:id/paid — confirm a payment, which starts or extends the plan
router.post('/bills/:id/paid', async (req, res) => {
  try {
    const { error } = await markBillPaid(req.params.id);
    if (error === 'not_found') return res.status(404).json({ success: false, error: 'Bill not found.' });
    if (error) return res.status(409).json({ success: false, error: 'This bill was already paid or cancelled.' });
    res.json({ success: true, message: 'Payment recorded.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to record the payment.' });
  }
});

module.exports = router;