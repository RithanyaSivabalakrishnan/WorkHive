// backend/server.js
// ─────────────────────────────────────────────────
//  SaaS PM — Entry point: starts the server and scheduled jobs
//  Start with: node server.js
//  Runs on:    http://localhost:3000
// ─────────────────────────────────────────────────

const cron = require('node-cron');
const app = require('./app'); // Also loads .env
const { createRenewalBills } = require('./services/billing');
const { checkOutEveryone } = require('./services/attendance');

const PORT = process.env.PORT || 3000;
const INDIAN_TIME = { timezone: 'Asia/Kolkata' }; // for the daily jobs: servers often run on UTC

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

// Renewal bills (runs every day at 00:05, because plans can end on any day of the month)
cron.schedule('5 0 * * *', async () => {
  try {
    console.log(`✅ Renewal bills created: ${await createRenewalBills()}`);
  } catch (err) {
    console.error('❌ Renewal bill error:', err);
  }
}, INDIAN_TIME);

// Auto Check-Out Cron (runs every day at 23:59)
cron.schedule('59 23 * * *', async () => {
  console.log('⏰ Running daily auto check-out job...');
  try {
    console.log(`✅ Auto check-out complete. Updated ${await checkOutEveryone()} users.`);
  } catch (err) {
    console.error('❌ Auto check-out cron error:', err);
  }
}, INDIAN_TIME);
