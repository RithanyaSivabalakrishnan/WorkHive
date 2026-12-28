// The only place where plans, prices (in rupees) and limits are defined.
// landing.html shows the same prices; tests/billing.test.js checks that they match.
const UNLIMITED = -1;

const PLANS = {
  free: {
    name: 'Free',
    prices: { monthly: 0, annual: 0, lifetime: 0 },
    limits: { users: 3, projects: 5 },
  },
  pro: {
    name: 'Pro',
    prices: { monthly: 299, annual: 2999, lifetime: 4999 },
    limits: { users: 20, projects: 50 },
  },
  ultra: {
    name: 'Ultra',
    prices: { monthly: 499, annual: 5099, lifetime: 14999 },
    limits: { users: 100, projects: 200 },
  },
  enterprise: {
    name: 'Enterprise',
    prices: { monthly: 999, annual: 10099, lifetime: 23999 },
    limits: { users: UNLIMITED, projects: UNLIMITED },
  },
};

const isPlan = (plan) => Object.hasOwn(PLANS, plan ?? '');
const isCycle = (cycle) => Object.hasOwn(PLANS.free.prices, cycle ?? '');
const listPlans = () => Object.entries(PLANS).map(([id, plan]) => ({ id, ...plan }));

module.exports = { PLANS, UNLIMITED, isPlan, isCycle, listPlans };
