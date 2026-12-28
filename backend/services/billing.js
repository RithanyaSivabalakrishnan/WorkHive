// Subscriptions and bills.
//   admin chooses a paid plan -> an unpaid bill is created, nothing else changes
//   the bill is paid          -> the plan starts, or is extended
// For now the platform owner confirms payments by hand. A payment provider would call
// markBillPaid() from its webhook instead; the rest stays the same.
const db = require('../db');
const { withTransaction } = require('./transaction');
const { PLANS } = require('./plans');

const RENEWAL_DAYS = 7; // a renewal bill is made this many days before the plan ends

// A paid plan without an end date counts as expired, unless it was bought for life.
// The last day itself is still included.
const EXPIRED_SQL = `(plan <> 'free' AND COALESCE(billing_cycle, '') <> 'lifetime'
                      AND (subscription_end IS NULL OR subscription_end < CURDATE()))`;

// `limits` are the ones that apply now: Free limits once a paid plan has expired.
// With lock = true, `conn` must be in a transaction. Requests from the same company then
// wait here one after another, so "count, compare, insert" cannot overlap.
async function getSubscription(tenantId, { conn = db, lock = false } = {}) {
  const [[row]] = await conn.query(
    `SELECT plan, billing_cycle, subscription_end, ${EXPIRED_SQL} AS expired,
            GREATEST(DATEDIFF(subscription_end, CURDATE()), 0) AS days_left
     FROM tenants WHERE tenant_id = ? ${lock ? 'FOR UPDATE' : ''}`,
    [tenantId]
  );
  const expired = Boolean(row.expired);
  return { ...row, expired, limits: PLANS[expired ? 'free' : row.plan].limits };
}

// Explains a limit to the user, for example: "Your Pro plan has expired, so ..."
function limitMessage({ plan, expired, limits }, what) {
  const { name } = PLANS[plan];
  return expired
    ? `Your ${name} plan has expired, so the Free limit of ${limits[what]} ${what} applies. Renew to add more.`
    : `Your ${name} plan allows a maximum of ${limits[what]} ${what}. Please upgrade to add more.`;
}

// The one place where bills are created. The caller holds the company's lock.
async function createBill(conn, tenantId, plan, cycle) {
  const price = PLANS[plan].prices[cycle];
  const [result] = await conn.query(
    `INSERT INTO billing_summary (tenant_id, billing_period, plan, billing_cycle, base_charge, total_due)
     VALUES (?, DATE_FORMAT(CURDATE(), '%Y-%m'), ?, ?, ?, ?)`,
    [tenantId, plan, cycle, price, price]
  );
  return result.insertId;
}

const cancelOpenBills = (conn, tenantId) => conn.query(
  "UPDATE billing_summary SET status = 'cancelled' WHERE tenant_id = ? AND status = 'pending' AND plan IS NOT NULL",
  [tenantId]
);

async function choosePlan(tenantId, plan, cycle) {
  return withTransaction(async (conn) => {
    await getSubscription(tenantId, { conn, lock: true });
    await cancelOpenBills(conn, tenantId); // the new choice replaces an unpaid one

    if (plan === 'free') {
      await conn.query(
        `UPDATE tenants SET plan = 'free', billing_cycle = NULL, subscription_start = CURDATE(), subscription_end = NULL
         WHERE tenant_id = ?`,
        [tenantId]
      );
      return { active: true };
    }
    return { active: false, bill_id: await createBill(conn, tenantId, plan, cycle) };
  });
}

// Returns { error: 'not_found' | 'not_open' } or {}
async function markBillPaid(billId) {
  const [[bill]] = await db.query(
    'SELECT tenant_id, plan, billing_cycle FROM billing_summary WHERE id = ?', [billId]
  );
  if (!bill) return { error: 'not_found' };

  return withTransaction(async (conn) => {
    const current = await getSubscription(bill.tenant_id, { conn, lock: true });

    // Only the first of several requests finds the bill still pending
    const [paid] = await conn.query(
      "UPDATE billing_summary SET status = 'paid' WHERE id = ? AND status = 'pending'", [billId]
    );
    if (paid.affectedRows === 0) return { error: 'not_open' };
    if (!bill.plan) return {}; // an old bill from before bills carried a plan

    // Renewing the same plan early must not lose the days already paid for
    const extend = current.plan === bill.plan && !current.expired && current.subscription_end;
    const step = { monthly: '1 MONTH', annual: '1 YEAR' }[bill.billing_cycle]; // none for lifetime
    const start = extend ? 'subscription_end + INTERVAL 1 DAY' : 'CURDATE()';
    const [[period]] = await conn.query(
      `SELECT ${start} AS start,
              ${step ? `${extend ? 'subscription_end' : 'CURDATE()'} + INTERVAL ${step}` : 'NULL'} AS end
       FROM tenants WHERE tenant_id = ?`,
      [bill.tenant_id]
    );
    await conn.query('UPDATE billing_summary SET period_start = ?, period_end = ? WHERE id = ?',
      [period.start, period.end, billId]);
    await conn.query(
      `UPDATE tenants
       SET plan = ?, billing_cycle = ?, subscription_start = IF(?, subscription_start, CURDATE()), subscription_end = ?
       WHERE tenant_id = ?`,
      [bill.plan, bill.billing_cycle, Boolean(extend), period.end, bill.tenant_id]
    );
    return {};
  });
}

// Run daily by server.js. Safe to run twice: a company with an unpaid bill gets no other.
async function createRenewalBills() {
  const [tenants] = await db.query(
    `SELECT tenant_id FROM tenants
     WHERE plan <> 'free' AND billing_cycle IN ('monthly', 'annual')
       AND subscription_end <= CURDATE() + INTERVAL ? DAY`,
    [RENEWAL_DAYS]
  );
  let created = 0;
  for (const { tenant_id } of tenants) {
    await withTransaction(async (conn) => {
      const { plan, billing_cycle } = await getSubscription(tenant_id, { conn, lock: true });
      const [open] = await conn.query(
        "SELECT id FROM billing_summary WHERE tenant_id = ? AND status = 'pending' AND plan IS NOT NULL", [tenant_id]
      );
      if (open.length > 0 || !['monthly', 'annual'].includes(billing_cycle)) return;
      await createBill(conn, tenant_id, plan, billing_cycle);
      created += 1;
    });
  }
  return created;
}

async function listBills(tenantId) {
  const [bills] = await db.query(
    `SELECT id, billing_period, plan, billing_cycle, period_start, period_end,
            base_charge, usage_charge, total_due, status
     FROM billing_summary WHERE tenant_id = ? ORDER BY id DESC LIMIT 12`,
    [tenantId]
  );
  return bills;
}

async function listUnpaidBills() {
  const [bills] = await db.query(
    `SELECT b.id, b.tenant_id, t.name AS org_name, b.plan, b.billing_cycle, b.billing_period, b.total_due, b.created_at
     FROM billing_summary b JOIN tenants t ON b.tenant_id = t.tenant_id
     WHERE b.status = 'pending' AND b.total_due > 0
     ORDER BY b.created_at, b.id`
  );
  return bills;
}

module.exports = {
  getSubscription, limitMessage, choosePlan, markBillPaid, createRenewalBills, listBills, listUnpaidBills,
};
