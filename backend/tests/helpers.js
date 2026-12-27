const request = require('supertest');
const app = require('../app');

// Sample users from database/seed.sql (company: TechCorp)
const USERS = {
  admin: 'arun@techcorp.com',
  manager: 'meena@techcorp.com',
  employee: 'raj@techcorp.com',
};
const PASSWORD = 'password123';

const login = (email, password = PASSWORD) =>
  request(app).post('/api/auth/login').send({ email, password });

async function tokenFor(role) {
  const res = await login(USERS[role]);
  return res.body.data.token;
}

module.exports = { app, request, login, tokenFor, USERS, PASSWORD };
