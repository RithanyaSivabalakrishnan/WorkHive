// backend/routes/auth.js
// Public routes — no auth middleware needed
// POST /api/auth/register  → Create tenant + admin user
// POST /api/auth/login     → Verify credentials, return JWT
//
// Schema fixes applied:
//   - users.first_name + last_name  (replaces users.name)
//   - users.role_id FK → roles.name (replaces users.role ENUM)
//   - users.is_active check added

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const db = require('../db');
const { createCode, useCode } = require('../services/codes');
const { loginLimits, codeLimit, sendCodeLimit } = require('../middleware/rateLimit');
const router = express.Router();

const TOO_MANY_CODES = 'Too many codes requested. Please try again in an hour.';

// Compared against when the email is unknown, so that answer takes as long as a wrong password.
const NO_USER_HASH = bcrypt.hashSync('no such user', 12);

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Finds the active user whose work email and backup contact both match.
async function findByContact(workEmail, contact) {
  const [[user]] = await db.query(
    `SELECT user_id, secondary_email, phone, CONCAT(first_name,' ',last_name) AS name
     FROM users
     WHERE email = ? AND (secondary_email = ? OR phone = ?) AND is_active = 1`,
    [workEmail.toLowerCase(), contact, contact]
  );
  return user;
}

// ─── Email Transporter (for failed login security alerts) ─────────────────────
const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 587,
  secure: false,          // false for port 587 (STARTTLS), true for port 465
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS   // Gmail App Password
  }
});

// ── Verify on startup ──────────────────────────────────────────
transporter.verify((error, success) => {
  if (error) {
    console.error('❌ Mailer config error:', error.message);
  } else {
    console.log('✅ Mailer ready to send');
  }
});

// ─── Sign-up checks ───────────────────────────────────────────────────────────
// The browser checks these too, but anyone can call the API directly.
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_FORMAT = /^[+]?[\d\s\-()]{7,15}$/;

// Returns { error } or { values } with the text trimmed and emails in lower case.
function checkRegistration(body = {}) {
  const values = {
    org_name: text(body.org_name),
    admin_name: text(body.admin_name),
    admin_email: text(body.admin_email).toLowerCase(),
    admin_password: typeof body.admin_password === 'string' ? body.admin_password : '',
    secondary_email: text(body.secondary_email).toLowerCase(),
    phone: text(body.phone),
    two_factor_enabled: body.two_factor_enabled === true,
  };

  if (!values.org_name || !values.admin_name || !values.admin_email || !values.admin_password)
    return { error: 'All required fields must be filled.' };
  if (values.org_name.length > 150)
    return { error: 'Organisation name must be at most 150 characters.' };
  if (values.admin_name.length > 80)
    return { error: 'Name must be at most 80 characters.' };
  if (values.admin_email.length > 150 || !EMAIL_FORMAT.test(values.admin_email))
    return { error: 'Enter a valid work email.' };
  if (values.admin_password.length < 8)
    return { error: 'Password must be at least 8 characters.' };
  if (values.secondary_email && (values.secondary_email.length > 150 || !EMAIL_FORMAT.test(values.secondary_email)))
    return { error: 'Enter a valid secondary email.' };
  if (values.secondary_email === values.admin_email)
    return { error: 'Secondary email must be different from your work email.' };
  if (values.phone && !PHONE_FORMAT.test(values.phone))
    return { error: 'Invalid phone number format.' };
  if (values.two_factor_enabled && !values.secondary_email)
    return { error: 'Two-step verification needs a secondary email to send codes to.' };

  return { values };
}

// ─── POST /api/auth/register ──────────────────────────────────────────────────
// Body: { org_name, admin_name, admin_email, admin_password,
//         secondary_email, phone, two_factor_enabled }
// Every company starts on the free plan. Admins change it from the dashboard.
router.post('/register', async (req, res) => {
  const { error, values } = checkRegistration(req.body);
  if (error) return res.status(400).json({ success: false, error });

  const {
    org_name, admin_name, admin_email, admin_password,
    secondary_email, phone, two_factor_enabled
  } = values;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [existing] = await conn.query('SELECT user_id FROM users WHERE email=?', [admin_email]);
    if (existing.length > 0) {
      await conn.rollback();
      return res.status(409).json({ success: false, error: 'Email already registered.' });
    }

    if (secondary_email) {
      const [secExisting] = await conn.query(
        'SELECT user_id FROM users WHERE email=? OR secondary_email=?',
        [secondary_email, secondary_email]
      );
      if (secExisting.length > 0) {
        await conn.rollback();
        return res.status(409).json({ success: false, error: 'Secondary email is already in use by another account.' });
      }
    }

    const [tenantResult] = await conn.query(
      'INSERT INTO tenants (name, plan) VALUES (?, ?)',
      [org_name, 'free']
    );
    const tenant_id = tenantResult.insertId;

    const nameParts = admin_name.split(/\s+/);
    const first_name = nameParts[0] || admin_name;
    const last_name = nameParts.slice(1).join(' ') || '';
    const password_hash = await bcrypt.hash(admin_password, 12);

    const [userResult] = await conn.query(
      `INSERT INTO users
         (tenant_id, role_id, first_name, last_name, email, password_hash,
          secondary_email, phone, two_factor_enabled, is_active)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [tenant_id, first_name, last_name, admin_email, password_hash,
        secondary_email || null, phone || null, two_factor_enabled ? 1 : 0]
    );

    await conn.query(
      `INSERT INTO analytics_summary
         (tenant_id, total_projects, active_projects, total_tasks,
          completed_tasks, pending_tasks, inprogress_tasks, total_teams, total_employees)
       VALUES (?, 0,0,0,0,0,0,0,0)`,
      [tenant_id]
    );

    await conn.commit();
    res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      data: { tenant_id, user_id: userResult.insertId, role: 'admin' }
    });
  } catch (err) {
    await conn.rollback();
    // Two sign-ups at the same moment can both pass the check above;
    // the unique rule on users.email stops the second one here.
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, error: 'Email already registered.' });
    }
    console.error('Register error:', err);
    res.status(500).json({ success: false, error: 'Registration failed.' });
  } finally {
    conn.release();
  }
});


// ─── POST /api/auth/forgot-password ──────────────────────────
// Send reset link to secondary_email or phone (phone = log for now)
router.post('/forgot-password', sendCodeLimit, async (req, res) => {
  const work_email = text(req.body?.work_email);
  const identifier = text(req.body?.identifier);

  if (!work_email || !identifier) {
    return res.status(400).json({
      success: false,
      error: 'Please enter both your work email and secondary email/phone.'
    });
  }

  try {
    const user = await findByContact(work_email, identifier);
    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'No account found. Make sure your work email and secondary contact match.'
      });
    }

    // Text messages are not connected yet. While developing, the code is printed below;
    // a live server must not write codes to its log.
    const byEmail = user.secondary_email?.toLowerCase() === identifier.toLowerCase();
    if (!byEmail && process.env.NODE_ENV === 'production') {
      return res.status(400).json({
        success: false,
        error: 'Codes by phone are not available yet. Please use your secondary email.'
      });
    }

    const otp = await createCode(user.user_id, 'reset_password', 15);
    if (!otp) return res.status(429).json({ success: false, error: TOO_MANY_CODES });

    // Send to secondary email
    if (byEmail) {
      try {
        await transporter.sendMail({
          from: `"ProjexPM Security" <${process.env.EMAIL_USER}>`,
          to: user.secondary_email,
          subject: '🔐 Password Reset OTP — ProjexPM',
          html: `
            <div style="font-family:sans-serif;max-width:480px;margin:auto">
              <h2 style="color:#01696f">Password Reset OTP</h2>
              <p>Hi ${user.name},</p>
              <p>Your OTP code is:</p>
              <div style="font-size:42px;font-weight:800;letter-spacing:10px;color:#01696f;padding:16px 0">${otp}</div>
              <p>This code expires in <strong>15 minutes</strong>.</p>
              <p style="color:#999;font-size:12px">If you didn't request this, ignore this email.</p>
            </div>
          `
        });
      } catch (e) {
        console.error('❌ Email failed:', e.message);
        return res.status(500).json({ success: false, error: 'Failed to send OTP. Please try again.' });
      }
    }

    // Send to phone (Twilio/MSG91)
    if (!byEmail) {
      console.log(`📱 SMS OTP for ${user.phone}: ${otp}`);
      // TODO: Twilio integration
    }

    res.json({
      success: true,
      message: `OTP sent to ${identifier.includes('@') ? identifier : 'your phone number'}.`
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' });
  }
});



// ─── POST /api/auth/reset-password ───────────────────────────
// Body: { work_email, identifier, otp, new_password }
router.post('/reset-password', codeLimit, async (req, res) => {
  const work_email = text(req.body?.work_email);
  const identifier = text(req.body?.identifier);
  const otp = text(req.body?.otp);
  const new_password = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

  if (!work_email || !identifier || !otp || !new_password) {
    return res.status(400).json({ success: false, error: 'All fields are required.' });
  }
  if (new_password.length < 8) {
    return res.status(400).json({ success: false, error: 'Password must be at least 8 characters.' });
  }

  try {
    const user = await findByContact(work_email, identifier);
    if (!user || !(await useCode(user.user_id, 'reset_password', otp))) {
      return res.status(400).json({ success: false, error: 'Invalid or expired OTP. Please try again.' });
    }

    const password_hash = await bcrypt.hash(new_password, 12);

    await db.query('UPDATE users SET password_hash=? WHERE user_id=?', [password_hash, user.user_id]);

    res.json({ success: true, message: 'Password reset successfully. You can now log in.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to reset password.' });
  }
});


// ─── POST /api/auth/verify-2fa ────────────────────────────────
// Second step of login when 2FA is on.
// Body: { challenge, otp } — `challenge` comes from POST /login and proves that the
// password step was passed, so a code alone is never enough.
router.post('/verify-2fa', codeLimit, async (req, res) => {
  const challenge = text(req.body?.challenge);
  const otp = text(req.body?.otp);
  if (!challenge || !otp)
    return res.status(400).json({ success: false, error: 'challenge and otp are required.' });

  const refuse = () => res.status(401).json({ success: false, error: 'Invalid or expired verification code.' });

  let userId;
  try {
    const payload = jwt.verify(challenge, process.env.JWT_SECRET);
    if (payload.purpose !== '2fa') return refuse(); // for example a normal login token
    userId = payload.user_id;
  } catch {
    return refuse();
  }

  try {
    if (!(await useCode(userId, 'login', otp))) return refuse();

    const [[user]] = await db.query(
      `SELECT u.user_id, u.tenant_id, CONCAT(u.first_name,' ',u.last_name) AS name, u.email,
              r.name AS role, t.name AS org_name, t.plan
       FROM users u
       JOIN roles r ON u.role_id = r.role_id
       JOIN tenants t ON u.tenant_id = t.tenant_id
       WHERE u.user_id=? AND u.is_active=1`,
      [userId]
    );
    if (!user) return refuse();

    // Issue JWT — user is now fully authenticated
    const token = jwt.sign(
      { user_id: user.user_id, tenant_id: user.tenant_id, role: user.role, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    // Optional: send login alert email — wrapped in try/catch so it never crashes the route
    try {
      await transporter.sendMail({
        from: `"ProjexPM Security" <${process.env.EMAIL_USER}>`,
        to: user.email,
        subject: `New login detected — ProjexPM`,
        html: `<p>Hi ${user.name}, a new login to your account was verified successfully.</p>`
      });
    } catch (emailErr) {
      console.warn('Login alert email failed (non-fatal):', emailErr.message);
      // Do NOT re-throw — email failure should not block login
    }

    // ✅ Send response ONCE, at the very end
    return res.json({
      success: true,
      message: 'Login successful.',
      data: {
        token,
        user: {
          user_id: user.user_id,
          name: user.name,
          email: user.email,
          role: user.role,
          org_name: user.org_name,
          plan: user.plan
        }
      }
    });

  } catch (err) {
    console.error('verify-2fa error:', err);
    return res.status(500).json({ success: false, error: 'Verification failed. Please try again.' });
  }
});


// ─── POST /api/auth/login ─────────────────────────────────────────────────────
// Body: { email, password }
// POST /api/auth/login
router.post('/login', loginLimits, async (req, res) => {
  const email = text(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password)
    return res.status(400).json({ success: false, error: 'Email and password are required.' });

  try {
    const [[user]] = await db.query(
      `SELECT u.user_id, u.email, u.password_hash, u.two_factor_enabled,
              u.secondary_email, u.phone, u.is_active, u.tenant_id,
              CONCAT(u.first_name,' ',u.last_name) AS name,
              r.name AS role, t.name AS org_name, t.plan
       FROM users u
       JOIN roles r ON u.role_id = r.role_id
       JOIN tenants t ON u.tenant_id = t.tenant_id
       WHERE u.email = ?`,
      [email]
    );

    // MySQL treats ú and u as equal. Accept only the exact email, or each spelling
    // would get its own set of tries.
    const known = user?.email.toLowerCase() === email;
    const passwordMatch = await bcrypt.compare(password, known ? user.password_hash : NO_USER_HASH);
    if (!known || !passwordMatch)
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });

    // Only after the password check, so strangers cannot learn which accounts exist
    if (!user.is_active)
      return res.status(403).json({ success: false, error: 'Your account has been deactivated.' });

    // ── 2FA CHECK ──────────────────────────────────────────────
    if (user.two_factor_enabled) {
      const otp = await createCode(user.user_id, 'login', 10);
      if (!otp) return res.status(429).json({ success: false, error: TOO_MANY_CODES });

      // Send OTP to secondary email
      if (user.secondary_email) {
        try {
          await transporter.sendMail({
            from: `"ProjexPM Security" <${process.env.EMAIL_USER}>`,
            to: user.secondary_email,
            subject: '🔐 Your Login Verification Code — ProjexPM',
            html: `
              <div style="font-family:sans-serif;max-width:480px;margin:auto">
                <h2 style="color:#01696f">Two-Step Verification</h2>
                <p>Hi ${user.name},</p>
                <p>Someone is trying to log in to your ProjexPM account. Enter this code to continue:</p>
                <div style="font-size:48px;font-weight:800;letter-spacing:12px;color:#01696f;
                            padding:24px;background:#f3f0ec;border-radius:12px;text-align:center;margin:24px 0">
                  ${otp}
                </div>
                <p>This code expires in <strong>10 minutes</strong>.</p>
                <p style="color:#7a7974;font-size:13px">
                  If you didn't try to log in, your password may be compromised. 
                  Change it immediately at <a href="#">projexpm.com</a>.
                </p>
              </div>
            `
          });
        } catch (emailErr) {
          console.error('2FA email send failed:', emailErr.message);
          // Still return requires_2fa — don't block login over email failure
        }
      }

      // ⚠️ Return WITHOUT a JWT — user is not authenticated yet
      return res.json({
        success: true,
        requires_2fa: true,
        challenge: jwt.sign({ user_id: user.user_id, purpose: '2fa' }, process.env.JWT_SECRET, { expiresIn: '10m' }),
        message: `A verification code has been sent to your secondary email.`
      });
    }
    // ── END 2FA CHECK ──────────────────────────────────────────

    // 2FA not enabled — issue JWT immediately
    const token = jwt.sign(
      { user_id: user.user_id, tenant_id: user.tenant_id, role: user.role, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({
      success: true,
      message: 'Login successful.',
      data: {
        token,
        user: {
          user_id: user.user_id,
          name: user.name,
          email: user.email,
          role: user.role,
          org_name: user.org_name,
          plan: user.plan
        }
      }
    });

  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, error: 'Login failed. Please try again.' });
  }
});


module.exports = router;