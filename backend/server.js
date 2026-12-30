// backend/server.js
// ─────────────────────────────────────────────────
//  SaaS PM — Entry point: starts the server and scheduled jobs
//  Start with: node server.js
//  Runs on:    http://localhost:3000
// ─────────────────────────────────────────────────

const cron = require('node-cron');
require('dotenv').config();

const { findProblems } = require('./settings');
const problems = findProblems(process.env);
if (problems.length > 0) {
  console.error(`❌ The server cannot start:\n   ${problems.join('\n   ')}`);
  console.error('   Set these in backend/.env, or on your hosting site.');
  process.exit(1);
}

const app = require('./app');
const { checkEmail } = require('./services/email');
const { createRenewalBills } = require('./services/billing');
const { closePastDays } = require('./services/attendance');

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

// Daily jobs, just after midnight. Both are safe to run twice, so they also run at startup:
// that catches up on nights when the server was off or asleep.
async function runDailyJobs() {
  try {
    console.log(`✅ Forgotten check-outs closed: ${await closePastDays()}`);
    console.log(`✅ Renewal bills created: ${await createRenewalBills()}`);
  } catch (err) {
    console.error('❌ Daily job error:', err);
  }
}
runDailyJobs();
checkEmail();
// Indian time is stated because servers often run on UTC
cron.schedule('5 0 * * *', runDailyJobs, { timezone: 'Asia/Kolkata' });
