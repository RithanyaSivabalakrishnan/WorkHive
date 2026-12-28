// Runs once before all tests: builds a fresh saas_pm_test database from the
// same SQL files developers use. The real saas_pm database is never touched.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

const TEST_DB = 'saas_pm_test';

function readSql(file) {
  const sql = fs.readFileSync(path.join(__dirname, '../../../database', file), 'utf8');
  // Point every statement that names the database at the test one.
  const renamed = sql.replace(/\b(DROP DATABASE IF EXISTS|CREATE DATABASE|USE)\s+saas_pm\b/g, `$1 ${TEST_DB}`);
  if (/\bsaas_pm\b(?=\s*[;.\s]\s*)/.test(renamed.replace(/--.*$/gm, ''))) {
    throw new Error(`${file} still refers to the real saas_pm database. Stopping to protect it.`);
  }
  return renamed;
}

// DELIMITER is a command of the mysql program, not SQL, so split on $$ ourselves.
function splitTriggers(sql) {
  const [drops, rest] = sql.split('DELIMITER $$');
  const bodies = rest.split('DELIMITER ;')[0].split('$$').map((s) => s.trim()).filter(Boolean);
  return [drops, ...bodies];
}

module.exports = async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    charset: 'utf8mb4',
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1'].includes(process.env.DB_HOST || 'localhost'), // same rule as db.js
    multipleStatements: true,
  });
  try {
    await conn.query(readSql('schema.sql'));
    await conn.query(readSql('seed.sql'));
    for (const statement of splitTriggers(readSql('saas_pm_triggers.sql'))) {
      await conn.query(statement);
    }
    // Same password (password123) with a fast hash: bcrypt is slow on purpose, tests need not be
    await conn.query('UPDATE users SET password_hash = ?', [bcrypt.hashSync('password123', 4)]);
  } finally {
    await conn.end();
  }
};
