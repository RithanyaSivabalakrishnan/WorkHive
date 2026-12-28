// Login tokens. The token says who the user is; middleware/auth.js checks on every
// request that this is still true.
const jwt = require('jsonwebtoken');

// `user` needs: user_id, tenant_id, role, email, token_version.
// Raising users.token_version ends every session that has an older number.
function createLoginToken(user) {
  return jwt.sign(
    {
      user_id: user.user_id,
      tenant_id: user.tenant_id,
      role: user.role,
      email: user.email,
      version: user.token_version,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

module.exports = { createLoginToken };
