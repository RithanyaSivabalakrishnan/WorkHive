// backend/server.js
// ─────────────────────────────────────────────────
//  SaaS PM — Entry point: starts the server and scheduled jobs
//  Start with: node server.js
//  Runs on:    http://localhost:3000
// ─────────────────────────────────────────────────

const cron = require('node-cron');
const app = require('./app'); // Also loads .env
const db = require('./db');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🚀  SaaS PM Server running`);
  console.log(`📡  http://localhost:${PORT}`);
  console.log(`🌍  Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  console.log('  Available API endpoints:');
  console.log('  POST  /api/auth/register');
  console.log('  POST  /api/auth/login');
  console.log('  GET   /api/admin/...');
  console.log('  GET   /api/manager/...');
  console.log('  GET   /api/employee/...');
  console.log('  GET   /api/health');
  console.log('');
});

cron.schedule('0 0 1 * *', async () => {
  console.log('⏰ Running monthly billing job...');
  try {
    const period = new Date().toISOString().slice(0, 7);
    const [tenants] = await db.query(`SELECT tenant_id, plan FROM tenants`);
    const PLAN_CHARGES = { free: 0, pro: 999, ultra: 2499, enterprise: 4999 };

    for (const tenant of tenants) {
      const [[existing]] = await db.query(
        `SELECT id FROM billing_summary WHERE tenant_id = ? AND billing_period = ?`,
        [tenant.tenant_id, period]
      );
      if (existing) continue;

      const base_charge = PLAN_CHARGES[tenant.plan] ?? 0;

      const [countRows] = await db.query(
        `SELECT
        (SELECT COUNT(*) FROM tasks t
        JOIN projects p ON t.project_id = p.project_id
        WHERE p.tenant_id = ?) AS total_tasks,
        (SELECT COUNT(*) FROM users
        WHERE tenant_id = ? AND is_active = 1) AS active_users`,
        [tenant.tenant_id, tenant.tenant_id]
      );
      const counts = countRows[0] || { total_tasks: 0, active_users: 0 };

      const usage_charge = (counts.total_tasks * 0.5) + (counts.active_users * 10);
      const total_due = base_charge + usage_charge;

      await db.query(
        `INSERT INTO billing_summary
          (tenant_id, billing_period, base_charge, usage_charge, storage_gb, api_calls_used, total_due, status)
         VALUES (?, ?, ?, ?, 0, ?, ?, 'pending')`,
        [tenant.tenant_id, period, base_charge.toFixed(2),
        usage_charge.toFixed(2), counts.total_tasks, total_due.toFixed(2)]
      );
    }
    console.log(`✅ Billing complete for ${tenants.length} tenants — ${period}`);
  } catch (err) {
    console.error('❌ Billing cron error:', err);
  }
});

// Auto Check-Out Cron (runs every day at 23:59)
cron.schedule('59 23 * * *', async () => {
  console.log('⏰ Running daily auto check-out job...');
  try {
    const [result] = await db.query(
      `UPDATE attendance 
       SET clock_out = CONCAT(CURDATE(), ' 23:59:59') 
       WHERE clock_out IS NULL AND date = CURDATE()`
    );
    console.log(`✅ Auto check-out complete. Updated ${result.affectedRows} users.`);
  } catch (err) {
    console.error('❌ Auto check-out cron error:', err);
  }
});
