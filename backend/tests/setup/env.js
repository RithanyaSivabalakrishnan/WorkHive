// Runs before each test file. Values set here win over backend/.env,
// because dotenv never replaces a variable that already exists.
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'saas_pm_test';
process.env.JWT_SECRET = 'test-only-secret';
process.env.JWT_EXPIRES_IN = '1h';

// Low cost (4) keeps the tests fast. Real hashes use 12.
process.env.OWNER_EMAIL = 'owner@workhive.example';
process.env.OWNER_PASSWORD_HASH = require('bcryptjs').hashSync('owner-test-password', 4);
