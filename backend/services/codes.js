// Six-digit codes sent by email: for 2FA login, password reset and changing the
// secondary email. A six-digit code has only 900,000 values, so what keeps it safe is
// the small number of tries, not its length.
const crypto = require('crypto');
const db = require('../db');
const { withTransaction } = require('./transaction');

const MAX_ATTEMPTS = 5; // wrong tries before a code is cancelled
const MAX_SENDS = 5;    // codes per user and purpose in one hour

// A plain hash would not help: hashing all 900,000 codes takes under a second. An HMAC
// also needs JWT_SECRET, which is not in the database. Including the user and purpose
// means a code hash is valid for one person and one use only.
const hashCode = (userId, purpose, code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${userId}:${purpose}:${code}`).digest('hex');

// Creates a code, replacing any earlier one for the same purpose.
// Returns null when too many were sent in the last hour.
async function createCode(userId, purpose, minutes) {
  const code = crypto.randomInt(100000, 1000000).toString(); // Math.random() is predictable

  return withTransaction(async (conn) => {
    // Make sure the row exists and is locked, so requests at the same moment take turns
    await conn.query(
      `INSERT INTO verification_codes (user_id, purpose) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)`,
      [userId, purpose]
    );
    const [[row]] = await conn.query(
      `SELECT sent_count, window_started_at > NOW() - INTERVAL 1 HOUR AS same_hour
       FROM verification_codes WHERE user_id = ? AND purpose = ? FOR UPDATE`,
      [userId, purpose]
    );
    if (row.same_hour && row.sent_count >= MAX_SENDS) return null;

    await conn.query(
      `UPDATE verification_codes
       SET code_hash = ?, expires_at = NOW() + INTERVAL ? MINUTE, attempts = 0,
           sent_count = ?, window_started_at = IF(?, window_started_at, NOW())
       WHERE user_id = ? AND purpose = ?`,
      [hashCode(userId, purpose, code), minutes, row.same_hour ? row.sent_count + 1 : 1,
        row.same_hour, userId, purpose]
    );
    return code;
  });
}

// True when the code is right. It then stops working, so it can be used only once.
async function useCode(userId, purpose, code) {
  // Count the try before looking at the code, in one statement. Checking first and
  // counting later would let many guesses through if they arrive together.
  const [counted] = await db.query(
    `UPDATE verification_codes SET attempts = attempts + 1
     WHERE user_id = ? AND purpose = ? AND attempts < ? AND expires_at > NOW()`,
    [userId, purpose, MAX_ATTEMPTS]
  );
  if (counted.affectedRows === 0) return false;

  const [used] = await db.query(
    'DELETE FROM verification_codes WHERE user_id = ? AND purpose = ? AND code_hash = ?',
    [userId, purpose, hashCode(userId, purpose, code)]
  );
  return used.affectedRows === 1;
}

module.exports = { createCode, useCode };
