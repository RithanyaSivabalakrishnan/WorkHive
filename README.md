# SaaS Project Management System

> Multi-tenant SaaS platform with role-based access control, attendance tracking, project/task management, leave approvals, and subscription billing.

[![CI](https://github.com/RithanyaSivabalakrishnan/WorkHive/actions/workflows/ci.yml/badge.svg)](https://github.com/RithanyaSivabalakrishnan/WorkHive/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-1.0.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Node](https://img.shields.io/badge/node-v14+-brightgreen)
![MySQL](https://img.shields.io/badge/mysql-v5.7+-blue)

---

## Features

- **Multi-Tenant Architecture** — Isolated workspaces per organization
- **Role-Based Access Control** — Admin, Manager, Employee, Owner
- **Attendance Tracking** — Clock in/out with daily records
- **Leave Management** — Request, approve, and reject leaves
- **Project & Task Management** — Assign and track work
- **Notifications** — Real-time alerts
- **Subscription Billing** — Plans start when their bill is paid. The platform owner confirms payments; no payment provider is connected yet
- **Analytics** — Activity logs, metrics, monthly reports

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js v14+ |
| Framework | Express |
| Database | MySQL v5.7+ |
| Frontend | HTML5 + CSS3 + Alpine.js |
| Auth | JWT (jsonwebtoken) |
| Passwords | bcryptjs |
| Config | dotenv |
| Cross-Origin | CORS |

---

## Project Structure

```
saas-project/
├── Dockerfile                   # Builds the app image: API and web pages
├── docker-compose.yml           # Runs the app and MySQL together
├── backend/
│   ├── middleware/
│   │   ├── auth.js              # JWT verification
│   │   └── rbac.js              # Role-based access control
│   ├── routes/
│   │   ├── auth.js              # Login & Register
│   │   ├── admin.js             # Admin endpoints
│   │   ├── manager.js           # Manager endpoints
│   │   ├── employee.js          # Employee endpoints
│   │   ├── attendance.js        # Clock in/out, leave requests
│   │   ├── profile.js           # User profile
│   │   ├── owner.js             # SaaS owner routes
│   │   └── subscription.js      # Plan management
│   ├── tests/                   # API tests (npm test)
│   ├── app.js                   # Express app: middleware and routes
│   ├── server.js                # Entry point: starts server and scheduled jobs
│   ├── package.json             # Node dependencies
│   └── .env                     # ⚠️ YOU MUST CREATE THIS FILE (see below)
│
├── frontend/
│   ├── landing.html             # Home / marketing page
│   ├── login.html               # Login page
│   ├── register.html            # Sign up page
│   ├── dashboard.html           # Main app (all roles)
│   ├── profile.html             # Profile management
│   └── attendance.html          # Attendance page
│
└── database/
    ├── schema.sql               # All tables (the single source of truth)
    ├── seed.sql                 # Sample data for development
    ├── saas_pm_triggers.sql     # Triggers and stored procedures
    └── migrations/              # Changes for databases that already hold data
```

---

## Quick Start with Docker

With [Docker Desktop](https://www.docker.com/products/docker-desktop/) running, start the app and MySQL together from the main folder:

```bash
docker compose up --build
```

Open http://localhost:3000 and log in as `arun@techcorp.com` with the password `password123` (sample data).

- Stop with `Ctrl+C`. Your data is kept for next time.
- `docker compose down -v` deletes the data. Use it after changing `schema.sql` or `seed.sql`.
- Emails and the owner page are not set up here. For those, follow the steps below.
- For local use only: the passwords in `docker-compose.yml` are public.

---

## Setting Up on a New PC

Follow these steps **in order**.

---

### Step 1 — Install Prerequisites

Download and install:

- **Node.js** (v14+) → https://nodejs.org
- **MySQL** (v5.7+) → https://dev.mysql.com/downloads/mysql/
- **Git** (optional) → https://git-scm.com

Verify installations:

```bash
node --version    # Must show v14.x.x or higher
npm --version     # Must show 6.x.x or higher
mysql --version   # Must show 5.7+ or 8.x
```

---

### Step 2 — Get the Project Files

```bash
git clone <your-repo-url> saas-project
cd saas-project
```

Or manually download and place all files in the folder structure shown above.

---

### Step 3 — Install Node Dependencies

```bash
cd backend
npm install
```

This installs Express, MySQL2, JWT, bcryptjs, dotenv, CORS, and all other packages listed in `package.json`.

---

### Step 4 — Create the `.env` File ⚠️

> **This step is required. The server will not start without it.**
> This file is never committed to Git — you must create it manually.

Create a file named `.env` inside the `backend/` folder:

```bash
# Windows
type nul > .env

# macOS / Linux
touch .env
```

Open `.env` in your editor and paste the following, replacing values where marked:

```env
# Server
PORT=3000
NODE_ENV=development

# Database (MySQL)
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password_here       # ← CHANGE THIS
DB_NAME=saas_pm

# JWT Secret Key
# Generate one: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
JWT_SECRET=replace_with_a_long_random_string   # ← CHANGE THIS

# CORS (must match your frontend URL exactly)
CORS_ORIGIN=http://localhost:5500
```

**What to update:**

| Variable | What to set |
|----------|------------|
| `DB_PASSWORD` | Your MySQL root password |
| `JWT_SECRET` | A random 32+ character string |
| `DB_NAME` | Must be `saas_pm` (matches Step 5) |
| `CORS_ORIGIN` | `http://localhost:5500` or `http://127.0.0.1:5500` |

> ⚠️ Add `backend/.env` to your `.gitignore` so it is never committed.

---

### Step 5 — Create the Database

> ⚠️ `schema.sql` starts by **deleting** any existing `saas_pm` database. Back it up first if you need its data.

Run these commands from the project's main folder, **in this order**:

```bash
mysql -u root -p --default-character-set=utf8mb4 -e "source database/schema.sql"
mysql -u root -p --default-character-set=utf8mb4 saas_pm -e "source database/seed.sql"
mysql -u root -p --default-character-set=utf8mb4 saas_pm -e "source database/saas_pm_triggers.sql"
```

| File | What it does |
|------|--------------|
| `schema.sql` | Creates the database and all tables |
| `seed.sql` | Adds sample companies, users, projects and tasks |
| `saas_pm_triggers.sql` | Adds triggers and stored procedures |

Triggers go last because they would otherwise run for every sample row. To reset your data, run all three again.

Sample login: `arun@techcorp.com` with password `password123` (development only).

Verify tables exist:

```bash
mysql -u root -p saas_pm -e "SHOW TABLES;"
```

---

### Step 6 — Start the Backend

Open **Terminal 1**:

```bash
cd backend
node server.js
```

Expected output:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🚀 SaaS PM Server running
📡 http://localhost:3000
🌍 Environment: development
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Verify it is alive:

```bash
curl http://localhost:3000/api/health
# → {"success":true,"message":"SaaS PM API is running"}
```

---

### Step 7 — Start the Frontend

Open **Terminal 2**:

```bash
cd frontend

# Option A — Python (easiest, no install needed)
python -m http.server 5500

# Option B — Node
npx http-server -p 5500

# Option C — VS Code
# Install "Live Server" extension → right-click landing.html → Open with Live Server
```

---

### Step 8 — Open the App

With both servers running, open your browser:

| Page | URL |
|------|-----|
| Landing | `http://localhost:5500/landing.html` |
| Register | `http://localhost:5500/register.html` |
| Login | `http://localhost:5500/login.html` |
| Dashboard | `http://localhost:5500/dashboard.html` |
| API Base | `http://localhost:3000/api` |

The first registered account automatically becomes **Admin**.

---

## API Endpoints

### Authentication (Public)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Create tenant + admin account |
| `POST` | `/api/auth/login` | Login, returns JWT token |
| `GET` | `/api/health` | Server health check |

### Attendance (JWT required)

| Method | Endpoint | Role |
|--------|----------|------|
| `GET` | `/api/{role}/attendance/today` | All roles |
| `GET` | `/api/{role}/attendance/history` | All roles (last 7 records) |
| `POST` | `/api/{role}/attendance/check-in` | All roles |
| `PUT` | `/api/{role}/attendance/check-out` | All roles |
| `DELETE` | `/api/{role}/attendance/today` | All roles (undo check-in) |
| `PUT` | `/api/{role}/attendance/undo-check-out` | All roles |
| `GET` | `/api/manager/team/attendance?period=` | Manager |
| `GET` | `/api/admin/employees/attendance?period=` | Admin |

`{role}` is `admin`, `manager` or `employee`. `period` is `today`, `7days` or `30days`.

### Admin (Admin JWT required)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/admin/users` | List all users |
| `GET` | `/api/admin/teams` | List all teams |
| `GET` | `/api/admin/projects` | List all projects |
| `GET` | `/api/admin/tasks` | List all tasks |
| `PATCH` | `/api/admin/user/:id/role` | Change user role |

### Profile & Subscriptions

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/profile` | Get own profile |
| `PATCH` | `/api/profile` | Update own profile |
| `GET` | `/api/subscription/status` | Plan, end date and whether it has expired |
| `GET` | `/api/admin/subscription` | Plan, limits, bills and prices (admin) |
| `PUT` | `/api/admin/subscription` | Choose a plan: Free starts at once, a paid plan creates a bill (admin) |
| `GET` | `/api/owner/bills` | Bills waiting for payment (owner) |
| `POST` | `/api/owner/bills/:id/paid` | Confirm a payment, which starts the plan (owner) |

---

## Environment Variables Reference

| Variable | Description | Default | Required |
|----------|-------------|---------|----------|
| `PORT` | Backend port | `3000` | |
| `NODE_ENV` | Runtime mode | `development` | |
| `DB_HOST` | MySQL host | `localhost` | |
| `DB_PORT` | MySQL port | `3306` | |
| `DB_USER` | MySQL username | `root` | |
| `DB_PASSWORD` | MySQL password | — | ✅ |
| `DB_NAME` | Database name | `saas_pm` | ✅ |
| `JWT_SECRET` | JWT signing key (32+ chars) | — | ✅ |
| `OWNER_EMAIL` | Platform owner's login email for `owner.html` | — | Only for the owner page |
| `OWNER_PASSWORD_HASH` | Owner's hashed password, from `npm run owner:hash` | — | Only for the owner page |
| `CORS_ORIGIN` | Allowed frontend URL | `http://localhost:5500` | |

---

## Troubleshooting

### `Cannot find module 'express'`
You skipped `npm install`. Run:
```bash
cd backend && npm install
```

### `Error: connect ECONNREFUSED`
MySQL is not running or `.env` credentials are wrong. Test with:
```bash
mysql -u root -p -e "SELECT 1;"
```

### `405 Method Not Allowed` on API calls
Your frontend is calling the wrong port. All `fetch()` calls must point to `http://localhost:3000/api/...`, not port 5500. Set `API_BASE = "http://localhost:3000"` in your Alpine component.

### `Unexpected end of JSON input`
The server returned an error page (HTML) and the frontend tried to parse it as JSON. Add an `if (!r.ok)` check before calling `r.json()`.

### CORS error in browser
`CORS_ORIGIN` in `.env` must exactly match your frontend URL. VS Code Live Server uses `http://127.0.0.1:5500` — add both `localhost` and `127.0.0.1` to the origin array in `server.js`.

### `Invalid token` / Unauthorized
Make sure `JWT_SECRET` is set in `.env`. Clear `localStorage` in browser DevTools → Application tab, then log in again.

### Alpine: `x-if` can only be used on `<template>`
Use `x-show` on a regular element, or wrap the section in `<template x-if="...">`.

---

## Development Tips

Install `nodemon` for automatic server restart on file changes:

```bash
cd backend
npm install --save-dev nodemon
```

Update `package.json`:

```json
"scripts": {
  "start": "node server.js",
  "dev": "nodemon server.js"
}
```

Run with:

```bash
npm run dev
```

---

## Running the Tests

```bash
cd backend
npm run lint   # finds likely mistakes without running the code
npm test
```

GitHub runs both on every push to `main` and on every pull request, and also starts the Docker setup and logs in (`.github/workflows/ci.yml`).

MySQL must be running and `backend/.env` must exist. The tests build their own `saas_pm_test` database and never use `saas_pm`, so your MySQL user needs permission to create databases. No emails are sent.

---

## Security Checklist

Before going to production:

- [ ] `backend/.env` is in `.gitignore` and never committed
- [ ] `JWT_SECRET` is a random 32+ character string
- [ ] `NODE_ENV` is set to `production`
- [ ] HTTPS is enabled (use Nginx + Certbot)
- [ ] `CORS_ORIGIN` is restricted to your real domain only
- [ ] Run `npm audit fix` to patch known vulnerabilities

---

## Credits

WorkHive started as a two-person project by [PaariKarthikeyan](https://github.com/PaariKarthikeyan) and [Rithanya Sivabalakrishnan](https://github.com/RithanyaSivabalakrishnan).

- **Original implementation:** PaariKarthikeyan
- **Database design and feature planning:** both
- **Security, testing and reliability work (December 2026 onwards):** Rithanya Sivabalakrishnan

---

## License

MIT License — see `LICENSE` for details.

---

**Version:** 1.0.0 &nbsp;|&nbsp; **Last Updated:** April 2026
