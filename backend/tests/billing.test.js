const fs = require('fs');
const path = require('path');
const db = require('../db');
const { PLANS } = require('../services/plans');
const { createRenewalBills } = require('../services/billing');
const { app, request, login } = require('./helpers');

afterAll(() => db.end());

// Every test gets its own new company
let company;
let ownerToken;
let count = 0;
beforeAll(async () => {
  const res = await request(app).post('/api/owner/login')
    .send({ email: 'owner@workhive.example', password: 'owner-test-password' });
  ownerToken = res.body.data.token;
});
beforeEach(async () => {
  const email = `boss${++count}@billing.example`;
  const res = await request(app).post('/api/auth/register')
    .send({ org_name: `Billing ${count}`, admin_name: 'The Boss', admin_email: email, admin_password: 'password123' });
  company = { id: res.body.data.tenant_id, token: (await login(email)).body.data.token };
});

const call = (token, method, url, body) =>
  request(app)[method](`/api${url}`).set('Authorization', `Bearer ${token}`).send(body);
const choose = (plan, billing_cycle = 'monthly') =>
  call(company.token, 'put', '/admin/subscription', { plan, billing_cycle });
const subscription = async () => (await call(company.token, 'get', '/admin/subscription')).body.data;
const markPaid = (billId, token = ownerToken) => call(token, 'post', `/owner/bills/${billId}/paid`);
const openBills = async () => (await subscription()).billingHistory.filter((b) => b.status === 'pending');
const buy = async (plan, cycle) => {
  await choose(plan, cycle);
  const [bill] = await openBills();
  return markPaid(bill.id);
};
const setEnd = (days) => db.query(
  'UPDATE tenants SET subscription_end = CURDATE() + INTERVAL ? DAY WHERE tenant_id = ?', [days, company.id]
);
const daysLeft = async () => (await db.query(
  'SELECT DATEDIFF(subscription_end, CURDATE()) AS days FROM tenants WHERE tenant_id = ?', [company.id]
))[0][0].days;
const addProject = (name = 'p') => call(company.token, 'post', '/admin/projects', { name });

describe('choosing a paid plan', () => {
  test('creates a bill but does not start the plan', async () => {
    const res = await choose('pro');

    expect(res.status).toBe(202);
    expect(await subscription()).toMatchObject({ plan: 'free', limits: PLANS.free.limits });
    const bills = await openBills();
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ plan: 'pro', billing_cycle: 'monthly', total_due: '299.00' });
  });

  test('starts once the owner marks the bill as paid', async () => {
    expect((await buy('pro', 'monthly')).status).toBe(200);

    expect(await subscription()).toMatchObject({ plan: 'pro', expired: false, limits: PLANS.pro.limits });
    expect(await daysLeft()).toBeGreaterThanOrEqual(28);
    expect(await daysLeft()).toBeLessThanOrEqual(31);
  });

  test.each([['annual', 365, 366], ['lifetime', null, null]])('%s lasts the right time', async (cycle, min, max) => {
    await buy('ultra', cycle);

    if (min === null) expect(await daysLeft()).toBeNull();
    else {
      expect(await daysLeft()).toBeGreaterThanOrEqual(min);
      expect(await daysLeft()).toBeLessThanOrEqual(max);
    }
    expect((await subscription()).expired).toBe(false);
  });

  test('changing your mind replaces the unpaid bill', async () => {
    await choose('pro');
    await choose('enterprise', 'annual');

    const bills = await openBills();
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ plan: 'enterprise', total_due: '10099.00' });
  });

  test('clicking several times leaves one bill', async () => {
    await Promise.all([choose('pro'), choose('pro'), choose('pro'), choose('pro')]);

    expect(await openBills()).toHaveLength(1);
  });

  test.each([['gold', 'monthly'], ['pro', 'weekly'], [undefined, 'monthly'], ['constructor', 'monthly'], ['pro', 'constructor']])(
    'refuses plan %p with cycle %p', async (plan, cycle) => {
      expect((await call(company.token, 'put', '/admin/subscription', { plan, billing_cycle: cycle })).status).toBe(400);
      expect(await openBills()).toHaveLength(0);
    }
  );
});

describe('nobody gets a paid plan without paying', () => {
  test('a company admin cannot mark a bill as paid', async () => {
    await choose('enterprise');
    const [bill] = await openBills();

    expect((await markPaid(bill.id, company.token)).status).toBe(403);
    expect((await call(company.token, 'patch', `/admin/billing/${bill.id}/pay`)).status).toBe(404);
    expect((await call(company.token, 'post', '/subscription/renew', { plan: 'enterprise' })).status).toBe(404);
    expect((await subscription()).plan).toBe('free');
  });

  test('a cancelled bill cannot be paid', async () => {
    await choose('enterprise');
    const [old] = await openBills();
    await choose('pro');

    expect((await markPaid(old.id)).status).toBe(409);
    expect((await subscription()).plan).toBe('free');
  });

  test('marking a bill twice, even at once, gives the time only once', async () => {
    await choose('pro');
    const [bill] = await openBills();

    const results = await Promise.all([markPaid(bill.id), markPaid(bill.id), markPaid(bill.id)]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await daysLeft()).toBeLessThanOrEqual(31);
  });

  test('an unknown bill gives 404', async () => {
    expect((await markPaid(999999)).status).toBe(404);
  });
});

test('moving to Free is immediate and cancels the unpaid bill', async () => {
  await buy('pro', 'monthly');
  await choose('ultra');

  expect((await choose('free')).status).toBe(200);

  expect(await subscription()).toMatchObject({ plan: 'free', limits: PLANS.free.limits });
  expect(await openBills()).toHaveLength(0);
});

test('renewing the same plan early adds to the remaining time', async () => {
  await buy('pro', 'monthly');
  await setEnd(5);
  await buy('pro', 'monthly');

  expect(await daysLeft()).toBeGreaterThanOrEqual(5 + 28);
});

describe('when a paid plan has ended', () => {
  beforeEach(async () => {
    await buy('pro', 'monthly');
    for (let i = 0; i < 6; i++) expect((await addProject(`p${i}`)).status).toBe(201); // above the Free limit of 5
  });

  test('it still works on its last day', async () => {
    await setEnd(0);
    expect((await addProject()).status).toBe(201);
  });

  test('the Free limits apply, all data stays, and paying brings it back', async () => {
    await setEnd(-1);

    expect(await subscription()).toMatchObject({ plan: 'pro', expired: true, limits: PLANS.free.limits });
    const refused = await addProject();
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/expired/i);
    expect((await call(company.token, 'get', '/admin/projects')).body.data).toHaveLength(6);

    await buy('pro', 'monthly');
    expect((await addProject()).status).toBe(201);
    expect(await daysLeft()).toBeGreaterThanOrEqual(28); // counted from today, not from the old end
  });

  test('the user limit falls back too', async () => {
    const addUser = (i) => call(company.token, 'post', '/admin/employees',
      { name: `U ${i}`, email: `u${i}.${company.id}@billing.example`, password: 'password123', role: 'employee' });
    for (let i = 0; i < 2; i++) await addUser(i); // 3 users, the Free limit
    await setEnd(-1);

    const res = await addUser(9);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/expired/i);
  });
});

describe('the daily renewal job', () => {
  const billsFor = async () => (await db.query(
    'SELECT * FROM billing_summary WHERE tenant_id = ? AND status = ?', [company.id, 'pending']
  ))[0];

  test('bills a plan that ends within 7 days, once, at the same price', async () => {
    await buy('ultra', 'annual');
    await setEnd(7);

    await createRenewalBills();
    await createRenewalBills();

    const bills = await billsFor();
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ plan: 'ultra', billing_cycle: 'annual', total_due: '5099.00' });
  });

  test('leaves other companies alone', async () => {
    await createRenewalBills(); // Free
    expect(await billsFor()).toHaveLength(0);

    await buy('pro', 'monthly');
    await setEnd(8);
    await createRenewalBills(); // ends too late to bill now
    expect(await billsFor()).toHaveLength(0);

    await buy('pro', 'lifetime');
    await createRenewalBills();
    expect(await billsFor()).toHaveLength(0);
  });
});

test('the owner sees unpaid bills with the company name', async () => {
  await choose('pro');

  const { data } = (await call(ownerToken, 'get', '/owner/bills')).body;

  expect(data).toContainEqual(expect.objectContaining({ org_name: `Billing ${count}`, plan: 'pro', total_due: '299.00' }));
  expect((await call(company.token, 'get', '/owner/bills')).status).toBe(403);
});

test('the dashboard and the pricing page use the same prices', async () => {
  const { plans } = await subscription();
  expect(plans.map((p) => p.id)).toEqual(Object.keys(PLANS));

  // landing.html is a plain page with its own copy of the prices, so compare them here
  const html = fs.readFileSync(path.join(__dirname, '../../frontend/landing.html'), 'utf8');
  for (const plan of plans) {
    for (const [cycle, price] of Object.entries(plan.prices)) {
      const section = html.slice(html.search(new RegExp(`class="price-plan[^"]*">${plan.name}<`)));
      expect(section.match(new RegExp(`data-${cycle}="([\\d,]+)"`))[1].replace(/,/g, '')).toBe(String(price));
    }
  }
});
