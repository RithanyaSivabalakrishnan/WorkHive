// Rules about projects that several routes share.
const db = require('../db');

const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['active', 'on_hold', 'completed', 'cancelled'];

// SQL for a project's progress in percent. The query must name the projects table "p".
// Calculated on every read, so it can never disagree with the tasks.
// A project without tasks counts as 100% once it is marked completed.
const PROGRESS_SQL = `(
  SELECT CAST(
    IF(COUNT(*) = 0,
       IF(p.status = 'completed', 100, 0),
       ROUND(100 * SUM(pt.status = 'completed') / COUNT(*)))
    AS SIGNED)
  FROM tasks pt WHERE pt.project_id = p.project_id
)`;

// True only for a real calendar date written as YYYY-MM-DD.
function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

// True when a task date falls after its project's estimated end date.
// Both are YYYY-MM-DD text, which sorts in date order.
// Another company's project counts as not found, so its dates are never revealed.
async function isAfterProjectEnd(date, projectId, tenantId) {
  if (!date) return false;
  const [[project]] = await db.query(
    'SELECT est_end_date FROM projects WHERE project_id = ? AND tenant_id = ?', [projectId, tenantId]
  );
  return Boolean(project?.est_end_date) && String(date).slice(0, 10) > project.est_end_date;
}

module.exports = { PRIORITIES, STATUSES, PROGRESS_SQL, isRealDate, isAfterProjectEnd };
