// Limits how often someone can guess a password or ask for a code.
// The counts are kept in this process's memory. Running several servers would need a
// shared store such as Redis.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const limit = (options) => rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  standardHeaders: true,    // tells the browser when to try again
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again in 15 minutes.' },
  ...options,
});

// The visitor's address. A hosting site puts a proxy in front of the server, so req.ip would be
// the proxy's address for everyone. The proxy writes the real one in a header, whose name is in
// CLIENT_IP_HEADER. Leave that empty without such a proxy: visitors could then fake the header.
function address(req) {
  const header = process.env.CLIENT_IP_HEADER;
  return ipKeyGenerator((header && req.get(header)) || req.ip); // groups one IPv6 network's addresses
}
const normalEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

// 10 failures for one email from one address. Not for the email alone: that would let
// anyone lock a person out of their account just by typing wrong passwords.
const perAccount = () => limit({
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${normalEmail(req.body?.email)}|${address(req)}`,
});

// 50 failures from one address, for someone trying one password on many emails.
// Higher, because a whole office can share one address.
const perAddress = () => limit({ limit: 50, skipSuccessfulRequests: true, keyGenerator: address });

module.exports = {
  loginLimits: [perAddress(), perAccount()],
  ownerLoginLimits: [perAddress(), perAccount()],
  codeLimit: perAddress(),
  sendCodeLimit: limit({ limit: 20, keyGenerator: address }),
  // Runs after the auth middleware
  passwordChangeLimit: limit({
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `user:${req.user.user_id}`,
  }),
};
