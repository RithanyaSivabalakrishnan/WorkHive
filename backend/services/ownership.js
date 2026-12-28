// Checks that a record belongs to a company before a route uses its ID.
// An ID from the browser proves nothing: anyone can type any number.
const db = require('../db');

async function projectInTenant(projectId, tenantId) {
  const [rows] = await db.query(
    'SELECT 1 FROM projects WHERE project_id = ? AND tenant_id = ?', [projectId, tenantId]
  );
  return rows.length > 0;
}

async function teamInTenant(teamId, tenantId) {
  const [rows] = await db.query(
    'SELECT 1 FROM teams WHERE team_id = ? AND tenant_id = ?', [teamId, tenantId]
  );
  return rows.length > 0;
}

// Only active users, because this is asked before giving someone a team.
// Pass a role ('manager', 'employee') to also require that role.
async function activeUserInTenant(userId, tenantId, role = null) {
  const [rows] = await db.query(
    `SELECT 1 FROM users u JOIN roles r ON u.role_id = r.role_id
     WHERE u.user_id = ? AND u.tenant_id = ? AND u.is_active = 1 AND (? IS NULL OR r.name = ?)`,
    [userId, tenantId, role, role]
  );
  return rows.length > 0;
}

module.exports = { projectInTenant, teamInTenant, activeUserInTenant };
