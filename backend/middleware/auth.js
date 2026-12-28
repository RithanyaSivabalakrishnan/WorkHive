// backend/middleware/auth.js
// Checks the login token on every protected route.
// On success: attaches req.user = { user_id, tenant_id, role, email }
// On failure: 401, which makes the dashboards go to the login page.
//             (403 is for a user who is logged in but not allowed; see rbac.js)

const jwt = require('jsonwebtoken');
const db = require('../db');

const refuse = (res, error) => res.status(401).json({ success: false, error });

const authMiddleware = async (req, res, next) => {
  // 1. Read the token from the header: "Authorization: Bearer <token>"
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) return refuse(res, 'Access denied. No token provided.');

  // 2. Was it made by this server, and is it still in date?
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return refuse(res, err.name === 'TokenExpiredError'
      ? 'Session expired. Please log in again.'
      : 'Invalid token. Please log in again.');
  }

  // The platform owner has no row in the users table (see routes/owner.js)
  if (claims.role === 'owner') {
    req.user = { role: 'owner' };
    return next();
  }

  // 3. Is what it says still true? A signed token cannot be taken back, so a user who
  //    was deactivated a minute ago still holds a valid one. Only the database knows.
  try {
    const [[user]] = await db.query(
      `SELECT u.user_id, u.tenant_id, u.email, u.is_active, u.token_version, r.name AS role
       FROM users u JOIN roles r ON u.role_id = r.role_id
       WHERE u.user_id = ?`,
      [claims.user_id ?? null]
    );
    const unchanged = user
      && user.is_active
      && user.role === claims.role
      && user.token_version === (claims.version ?? 0); // tokens from before versions existed count as 0
    if (!unchanged) return refuse(res, 'Your access has changed. Please log in again.');

    req.user = { user_id: user.user_id, tenant_id: user.tenant_id, role: user.role, email: user.email };
  } catch (err) {
    return next(err); // the database failed: refuse the request, do not let it through
  }
  next();
};

module.exports = authMiddleware;
