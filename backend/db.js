// backend/db.js
// MySQL2 Connection Pool
// Uses promise-based API so all queries use async/await
// All route files import this and call: db.query(sql, params) or db.getConnection()

const mysql  = require('mysql2');
require('dotenv').config();
const { databaseOptions } = require('./settings');

// The companies are in India, so "now" and "today" mean Indian time on every server.
const TIME_ZONE = '+05:30';

// Create a pool (reuses up to 10 connections simultaneously)
const pool = mysql.createPool({
  ...databaseOptions(process.env), // host, user, password and encryption
  database:          process.env.DB_NAME     || 'saas_pm',
  waitForConnections: true,   // Queue requests when pool is full
  connectionLimit:   10,      // Max simultaneous connections
  queueLimit:        0,       // Unlimited queue (0 = no limit)
  timezone:          TIME_ZONE, // How Node reads and writes dates. MySQL is told below
  dateStrings:       ['DATE'], // Return DATE as '2026-06-30'; a JS Date would shift it to the day before in JSON
  multipleStatements: false,  // Security: prevent SQL injection via multiple statements
});

// Makes NOW() and CURDATE() use the same zone. Runs once for each new connection.
pool.on('connection', (connection) => connection.query(`SET time_zone = '${TIME_ZONE}'`));

// Convert pool to use Promises (enables async/await)
const promisePool = pool.promise();

// ── Test the connection on startup ────────────────────────────────────────────
promisePool.query('SELECT 1')
  .then(() => console.log('✅  MySQL connected successfully'))
  .catch((err) => {
    console.error('❌  MySQL connection failed:', err.message);
    console.error('    Check your .env: DB_HOST, DB_USER, DB_PASSWORD, DB_NAME');
    process.exit(1); // Stop server if DB is unreachable
  });

// ── Export the promise pool ───────────────────────────────────────────────────
// Usage in routes:
//   const db = require('../db');
//
//   Simple query:
//   const [rows] = await db.query('SELECT * FROM users WHERE tenant_id = ?', [id]);
//
//   Transaction (uses a connection directly):
//   const conn = await db.getConnection();
//   await conn.beginTransaction();
//   await conn.query(...);
//   await conn.commit();
//   conn.release();

module.exports = promisePool;