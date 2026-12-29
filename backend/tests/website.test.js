const db = require('../db');
const { app, request } = require('./helpers');

afterAll(() => db.end());

describe('the web pages, served by the API server', () => {
  test('/ opens the landing page', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });

  test.each(['/login.html', '/admin/dashboard.html', '/js/api.js', '/css/style.css'])('%s is found', async (page) => {
    expect((await request(app).get(page)).status).toBe(200);
  });

  test.each(['/.env', '/backend/.env', '/..%2fbackend%2f.env', '/%2e%2e/backend/db.js', '/database/schema.sql'])(
    '%s stays private',
    async (file) => {
      expect((await request(app).get(file)).status).toBeGreaterThanOrEqual(400);
    }
  );

  test('an unknown API address still answers in JSON', async () => {
    const res = await request(app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});
