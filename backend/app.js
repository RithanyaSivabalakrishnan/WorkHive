// backend/app.js
// ─────────────────────────────────────────────────
//  SaaS PM — Express app: middleware, routes, error handling
//  Does not open a port or start scheduled jobs (see server.js),
//  so tests can load it safely.
// ─────────────────────────────────────────────────

require('dotenv').config(); // Load .env variables FIRST before anything else

const express = require('express');
const cors = require('cors');
const path = require('path');

// ── Import Middleware ─────────────────────────────
const auth = require('./middleware/auth');
const rbac = require('./middleware/rbac');

// ── Import Route Handlers ─────────────────────────
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const managerRoutes = require('./routes/manager');
const employeeRoutes = require('./routes/employee');
const attendanceRoutes = require('./routes/attendance');
const profileRoutes = require('./routes/profile');
const subscriptionRoutes = require('./routes/subscription');
const notificationRoutes = require('./routes/notifications');
const ownerRoutes = require('./routes/owner');

// ── Create Express App ────────────────────────────
const app = express();

// ════════════════════════════════════════════════
//  GLOBAL MIDDLEWARE
// ════════════════════════════════════════════════

// CORS — Allow requests from your frontend (adjust origin in production)
app.use(cors({
  origin: [
    'http://localhost:5500',   // VS Code Live Server default
    'http://127.0.0.1:5500',
    'http://localhost:5501',
    'http://127.0.0.1:5501',
    'http://localhost:3001',   // Alternative frontend port
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
}));

// The web pages. Only the frontend folder is public.
app.use(express.static(path.join(__dirname, '../frontend'), { index: 'landing.html' }));

// Parse incoming JSON request bodies
app.use(express.json());

// Parse URL-encoded form data (for HTML forms if needed)
app.use(express.urlencoded({ extended: true }));

// Request Logger (shows every incoming request in terminal)
app.use((req, res, next) => {
  const time = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
  console.log(`[${time}] ${req.method} ${req.url}`);
  next();
});

// ── Protected: anyone who belongs to a company (not the platform owner) ──
const companyUser = [auth, rbac('admin', 'manager', 'employee')];
app.use('/api/profile', companyUser, profileRoutes);
app.use('/api/subscription', companyUser, subscriptionRoutes);
app.use('/api/notifications', companyUser, notificationRoutes);

// ════════════════════════════════════════════════
//  ROUTES
// ════════════════════════════════════════════════

// ── Public Routes (no auth required) ─────────────
// POST /api/auth/register  → Create tenant + admin
// POST /api/auth/login     → Login, returns JWT
app.use('/api/auth', authRoutes);

// ── Protected: a user's own attendance, at the same address under each role ──
for (const role of ['admin', 'manager', 'employee']) {
  app.use(`/api/${role}/attendance`, auth, rbac(role), attendanceRoutes);
}

// ── Protected: Admin only ─────────────────────────
// auth    → Verifies JWT token
// rbac    → Checks role is 'admin'
app.use('/api/admin', auth, rbac('admin'), adminRoutes);

// admin routes already mounted with auth + rbac above

// ── Protected: Manager only ──────────────────────
app.use('/api/manager', auth, rbac('manager'), managerRoutes);

// ── Protected: Employee only ─────────────────────
app.use('/api/employee', auth, rbac('employee'), employeeRoutes);

// ── Health Check ──────────────────────────────────
// GET /api/health → Quick check that server is alive
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'SaaS PM API is running',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// ── Protected: Platform owner only ───────────────
// routes/owner.js checks the token itself, because its login route must stay open.
app.use('/api/owner', ownerRoutes);

// ════════════════════════════════════════════════
//  ERROR HANDLING
// ════════════════════════════════════════════════

// 404 — Route not found
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: `Route not found: ${req.method} ${req.url}`,
  });
});

// 500 — Global error handler (catches unhandled errors from routes)
app.use((err, req, res, next) => {
  console.error('🔥 Unhandled Error:', err.stack);
  res.status(err.status || 500).json({
    success: false,
    error: process.env.NODE_ENV === 'production'
      ? 'An unexpected error occurred.'
      : err.message,
  });
});

module.exports = app;
