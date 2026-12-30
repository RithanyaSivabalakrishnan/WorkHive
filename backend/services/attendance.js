// Attendance rules, the same for every role. Nothing here knows about HTTP:
// functions return data, or { error } when a rule says no.
const db = require('../db');

async function getToday(userId) {
  const [[record]] = await db.query('SELECT * FROM attendance WHERE user_id=? AND date=CURDATE()', [userId]);
  return record || null;
}

async function getHistory(userId) {
  const [records] = await db.query(
    'SELECT date, clock_in, clock_out, status FROM attendance WHERE user_id=? ORDER BY date DESC LIMIT 7',
    [userId]
  );
  return records;
}

async function checkIn(user) {
  try {
    await db.query(
      `INSERT INTO attendance (user_id, tenant_id, date, clock_in, status)
       VALUES (?, ?, CURDATE(), NOW(), 'present')`,
      [user.user_id, user.tenant_id]
    );
    return {};
  } catch (err) {
    // The table allows one record per person per day. Letting that rule decide, instead of
    // looking first, also covers a double-click, where both requests would find nothing.
    if (err.code === 'ER_DUP_ENTRY') return { error: 'Already checked in today.' };
    throw err;
  }
}

async function checkOut(userId) {
  // "clock_out IS NULL" makes the check and the change one step
  const [result] = await db.query(
    'UPDATE attendance SET clock_out=NOW() WHERE user_id=? AND date=CURDATE() AND clock_out IS NULL',
    [userId]
  );
  if (result.affectedRows > 0) return {};
  return { error: (await getToday(userId)) ? 'Already checked out today.' : 'No check-in record found for today.' };
}

async function undoCheckIn(userId) {
  const [result] = await db.query(
    'DELETE FROM attendance WHERE user_id=? AND date=CURDATE() AND clock_out IS NULL',
    [userId]
  );
  if (result.affectedRows > 0) return {};
  return { error: 'Cannot undo. You are not checked in, or already checked out.' };
}

async function undoCheckOut(userId) {
  const [result] = await db.query(
    'UPDATE attendance SET clock_out=NULL WHERE user_id=? AND date=CURDATE()',
    [userId]
  );
  return result.affectedRows > 0 ? {} : { error: 'Cannot undo. You have not checked in today.' };
}

// Which days a list covers. Only these fixed texts ever reach the SQL, never user input.
const PERIODS = {
  today: 'a.date = CURDATE()',
  '7days': 'a.date BETWEEN CURDATE() - INTERVAL 7 DAY AND CURDATE()',
  '30days': 'a.date BETWEEN CURDATE() - INTERVAL 30 DAY AND CURDATE()',
};
const daysIn = (period) => (Object.hasOwn(PERIODS, period) ? PERIODS[period] : PERIODS.today);

// Both lists use LEFT JOIN, so people without a record still appear.
async function getCompanyAttendance(tenantId, period) {
  const [rows] = await db.query(
    `SELECT u.user_id, CONCAT(u.first_name, ' ', u.last_name) AS name, u.email,
            r.name AS role, t.team_name AS team,
            a.date, a.clock_in, a.clock_out, a.status
     FROM users u
     JOIN roles r ON u.role_id = r.role_id
     LEFT JOIN team_members tm ON u.user_id = tm.employee_id
     LEFT JOIN teams t ON tm.team_id = t.team_id
     LEFT JOIN attendance a ON u.user_id = a.user_id AND ${daysIn(period)}
     WHERE u.tenant_id = ?
     ORDER BY a.date DESC, u.role_id ASC, u.first_name ASC`,
    [tenantId]
  );
  return rows;
}

// The team led by this manager; an empty list when they have none.
async function getTeamAttendance(manager, period) {
  const [rows] = await db.query(
    `SELECT u.user_id, CONCAT(u.first_name, ' ', u.last_name) AS name, u.email,
            a.date, a.clock_in, a.clock_out, a.status
     FROM teams t
     JOIN team_members tm ON tm.team_id = t.team_id
     JOIN users u ON tm.employee_id = u.user_id
     LEFT JOIN attendance a ON a.user_id = u.user_id AND ${daysIn(period)}
     WHERE t.manager_id = ? AND t.tenant_id = ?
     ORDER BY a.date DESC, u.first_name ASC`,
    [manager.user_id, manager.tenant_id]
  );
  return rows;
}

// For anyone who forgot to check out: ends the day at its last second. Run daily by server.js.
// Takes every past day, not only yesterday, because the server may have been off for a while.
async function closePastDays() {
  const [result] = await db.query(
    `UPDATE attendance SET clock_out = CONCAT(date, ' 23:59:59')
     WHERE clock_out IS NULL AND clock_in IS NOT NULL AND date < CURDATE()`
  );
  return result.affectedRows;
}

module.exports = {
  getToday, getHistory, checkIn, checkOut, undoCheckIn, undoCheckOut,
  getCompanyAttendance, getTeamAttendance, closePastDays,
};
