// Everything the server reads from .env (or from the hosting site's settings page) that needs
// more than a plain lookup. The functions take the settings as input, so tests can try any.
const isTrue = (value) => value === 'true';
const isLive = (env) => env.NODE_ENV === 'production';

// Checked by server.js before it starts. A weak secret would let anyone create login tokens.
function findProblems(env) {
  const secret = env.JWT_SECRET || '';
  const problems = [];
  if (!secret) problems.push('JWT_SECRET is missing.');
  else if (isLive(env) && (secret.length < 32 || secret.startsWith('replace_with'))) {
    problems.push('JWT_SECRET must be a random text of at least 32 characters.');
  }
  if (isLive(env) && !env.DB_PASSWORD) problems.push('DB_PASSWORD is missing.');
  return problems;
}

// Other web addresses that may call the API from a browser. This server sends the pages
// itself, so a live site needs none. Live Server (5500, 5501) is for development.
const DEVELOPMENT_ORIGINS = [
  'http://localhost:5500', 'http://127.0.0.1:5500',
  'http://localhost:5501', 'http://127.0.0.1:5501',
];
function allowedOrigins(env) {
  if (env.CORS_ORIGIN) return env.CORS_ORIGIN.split(',').map((origin) => origin.trim().replace(/\/$/, ''));
  return isLive(env) ? [] : DEVELOPMENT_ORIGINS;
}

function databaseOptions(env) {
  const host = env.DB_HOST || 'localhost';
  return {
    host,
    port: Number(env.DB_PORT) || 3306,
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD || '',
    charset: 'utf8mb4',
    // For a database reached over the internet: encrypt, and check it is the real one
    ...(isTrue(env.DB_SSL) && {
      ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true, verifyIdentity: true },
    }),
    // MySQL 8 sends a public key to protect the password at login. Without encryption, accept
    // it only from this computer or a private network, where nobody can swap the key.
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1'].includes(host) || isTrue(env.DB_PRIVATE_NETWORK),
  };
}

module.exports = { findProblems, allowedOrigins, databaseOptions };
