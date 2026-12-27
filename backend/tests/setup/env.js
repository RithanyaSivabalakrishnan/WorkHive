// Runs before each test file. Values set here win over backend/.env,
// because dotenv never replaces a variable that already exists.
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'saas_pm_test';
process.env.JWT_SECRET = 'test-only-secret';
process.env.JWT_EXPIRES_IN = '1h';
