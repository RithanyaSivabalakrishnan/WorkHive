# WorkHive

[![CI](https://github.com/RithanyaSivabalakrishnan/WorkHive/actions/workflows/ci.yml/badge.svg)](https://github.com/RithanyaSivabalakrishnan/WorkHive/actions/workflows/ci.yml)

A project management app that many companies share. Each company sees only its own people, projects and tasks, and each role (admin, manager, employee) has its own dashboard.

Built with Node.js, Express 5, MySQL 8 and Alpine.js.

<p>
  <img src="docs/admin-dashboard.png" alt="Admin dashboard with project and task totals and charts" width="72%">
  <img src="docs/employee-phone.png" alt="Employee dashboard on a phone" width="22%">
</p>

## Features

| Area | What you can do |
|------|-----------------|
| Projects and tasks | Admins create projects and give them to teams. Managers create and assign tasks. Employees update their status |
| Attendance | Check in and out. Managers see their team, admins see the company. Forgotten check-outs are closed each night |
| Communication | Team chat with replies and mentions, questions from employees to their manager, and notifications |
| Insights | Charts of task status, project progress and team workload |
| Plans | Free, Pro, Ultra and Enterprise, each with limits on users and projects. Plans expire and renewal bills are created automatically |
| Security | Two-step login, password reset by email, limits on wrong passwords, and sign-out of all other devices |

**Not built yet:** online payment (the platform owner confirms payments by hand), codes by text message, leave requests, and live updates (pages load new data when opened or refreshed).

## How it works

```mermaid
flowchart LR
  B[Browser<br>Alpine.js pages] -->|"HTTP + JWT"| E[Express]
  E --> A[Login check<br>token and role] --> R[Routes] --> S[Services<br>shared rules] --> D[(MySQL<br>triggers and procedures)]
  J[Daily jobs] --> S
```

Some decisions worth knowing:

- **Company separation:** every query is limited to the company in the user's token. Tests try to read and change another company's data and must fail.
- **Ending sessions:** each token carries the user's `token_version`. Raising the number in the database ends all older sessions at once.
- **Requests at the same moment:** plan limits and one-project-per-team are checked inside a transaction that locks the company's row, so two requests cannot both take the last place.
- **Time:** every connection uses Indian time, so "today" is right even on a server that runs on UTC.

## Run it with Docker

With [Docker Desktop](https://www.docker.com/products/docker-desktop/) running:

```bash
git clone https://github.com/RithanyaSivabalakrishnan/WorkHive.git
cd WorkHive
docker compose up --build
```

Open http://localhost:3000 and log in with the password `password123`:

| Role | Email |
|------|-------|
| Admin | `arun@techcorp.com` |
| Manager | `meena@techcorp.com` |
| Employee | `raj@techcorp.com` |

`Ctrl+C` stops it and keeps your data. `docker compose down -v` deletes the data, which you need after changing `schema.sql` or `seed.sql`. Email and the owner page are not set up in Docker.

## Run it without Docker

You need Node.js 24 or newer and MySQL 8.

**1. Create the database** from the main folder, in this order. `schema.sql` first **deletes** any existing `saas_pm` database.

```bash
mysql -u root -p --default-character-set=utf8mb4 -e "source database/schema.sql"
mysql -u root -p --default-character-set=utf8mb4 saas_pm -e "source database/seed.sql"
mysql -u root -p --default-character-set=utf8mb4 saas_pm -e "source database/saas_pm_triggers.sql"
```

To keep the data of an older version, run the newer files in `database/migrations/` in number order instead.

**2. Create `backend/.env`** by copying `backend/.env.example`, then fill in your MySQL password and a `JWT_SECRET`.

**3. Start the server**

```bash
cd backend
npm install
npm start
```

Open http://localhost:3000.

## Settings

These go in `backend/.env`, or on your hosting site's settings page.

| Name | Meaning | If left out |
|------|---------|-------------|
| `JWT_SECRET` | Signs login tokens. A live server needs at least 32 random characters | The server does not start |
| `JWT_EXPIRES_IN` | How long a login lasts | `7d` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME` | Where the database is | `localhost`, `3306`, `root`, `saas_pm` |
| `DB_PASSWORD` | Database password | A live server does not start |
| `DB_SSL` | `true` encrypts the database connection and checks the server's certificate | Not encrypted |
| `DB_PRIVATE_NETWORK` | `true` when the database is on the hosting site's private network | `false` |
| `EMAIL_USER`, `EMAIL_PASS` | Gmail address and app password for sending codes | Two-step login and password reset are off |
| `OWNER_EMAIL`, `OWNER_PASSWORD_HASH` | Login for `owner.html`. Make the hash with `npm run owner:hash` | The owner page is off |
| `CORS_ORIGIN` | Other websites that may call the API, separated by commas | Live Server while developing, none when live |
| `CLIENT_IP_HEADER` | Header in which the hosting site's proxy puts the visitor's address | The connection's own address |
| `NODE_ENV` | `production` on a live server | `development` |
| `PORT` | Port of the server | `3000` |

## Tests

```bash
cd backend
npm run lint
npm test
```

The tests call the real API against a real MySQL. They build their own `saas_pm_test` database and never touch `saas_pm`. No email is sent.

GitHub runs both on Node 24 and 26 for every push to `main` and every pull request. It also starts the Docker setup and logs in.

## API

Every answer is JSON: `{ "success": true, "data": ... }` or `{ "success": false, "error": "..." }`. Except for the login routes and the health check, send the token as `Authorization: Bearer <token>`.

### Everyone

| Method | Address | What it does |
|--------|---------|--------------|
| `GET` | `/api/health` | Shows that the server is running |
| `POST` | `/api/auth/register` | Creates a company and its admin |
| `POST` | `/api/auth/login` | Returns a token, or asks for a code if two-step login is on |
| `POST` | `/api/auth/verify-2fa` | Finishes a two-step login |
| `POST` | `/api/auth/forgot-password` | Sends a reset code |
| `POST` | `/api/auth/reset-password` | Sets a new password with that code |

### Any company user

`{role}` is `admin`, `manager` or `employee`.

| Method | Address | What it does |
|--------|---------|--------------|
| `GET` | `/api/profile` | Own profile |
| `PUT` | `/api/profile` | Changes it |
| `PUT` | `/api/profile/security` | Backup email, phone and two-step login |
| `PUT` | `/api/profile/password` | Changes the password and signs out other devices |
| `POST` | `/api/profile/sign-out-others` | Signs out other devices |
| `GET` | `/api/subscription/status` | Plan, end date and whether it has expired |
| `GET` | `/api/notifications` | Own notifications |
| `PUT` | `/api/notifications/read-all` | Marks all as read |
| `PUT` | `/api/notifications/:id/read` | Marks one as read |
| `GET` | `/api/{role}/attendance/today` | Today's record |
| `GET` | `/api/{role}/attendance/history` | Last 7 records |
| `POST` | `/api/{role}/attendance/check-in` | Checks in |
| `PUT` | `/api/{role}/attendance/check-out` | Checks out |
| `DELETE` | `/api/{role}/attendance/today` | Undoes a check-in |
| `PUT` | `/api/{role}/attendance/undo-check-out` | Undoes a check-out |

### Admin

| Method | Address | What it does |
|--------|---------|--------------|
| `GET` | `/api/admin/projects` | All projects |
| `POST` | `/api/admin/projects` | Creates one, within the plan's limit |
| `PUT` | `/api/admin/projects/:id` | Changes one |
| `DELETE` | `/api/admin/projects/:id` | Deletes one |
| `GET` | `/api/admin/employees` | Everyone in the company |
| `POST` | `/api/admin/employees` | Adds a person, within the plan's limit |
| `PATCH` | `/api/admin/employees/:id/status` | Deactivates or reactivates a person |
| `DELETE` | `/api/admin/employees/:id` | Deletes a person who has no work attached |
| `GET` | `/api/admin/employees/attendance` | Company attendance. `?period=today`, `7days` or `30days` |
| `GET` | `/api/admin/teams` | All teams |
| `POST` | `/api/admin/teams` | Creates one |
| `DELETE` | `/api/admin/teams/:id` | Deletes one |
| `POST` | `/api/admin/teams/:id/members` | Adds a member |
| `DELETE` | `/api/admin/teams/:id/members/:userId` | Removes a member |
| `GET` | `/api/admin/tasks` | All tasks |
| `POST` | `/api/admin/tasks` | Creates one |
| `GET` | `/api/admin/insights` | Numbers for the charts |
| `GET` | `/api/admin/subscription` | Plan, limits, bills and prices |
| `PUT` | `/api/admin/subscription` | Chooses a plan. Free starts at once, a paid plan creates a bill |

### Manager

| Method | Address | What it does |
|--------|---------|--------------|
| `GET` | `/api/manager/projects` | The team's projects |
| `GET` | `/api/manager/tasks` | Tasks this manager created |
| `GET` | `/api/manager/tasks/unassigned` | Tasks that nobody has |
| `POST` | `/api/manager/tasks` | Creates one |
| `PUT` | `/api/manager/tasks/:id` | Changes one |
| `PUT` | `/api/manager/tasks/:id/assign` | Gives it to someone |
| `DELETE` | `/api/manager/tasks/:id` | Deletes one |
| `GET` | `/api/manager/team` | The team |
| `PUT` | `/api/manager/team/rename` | Renames it |
| `GET` | `/api/manager/team/employee/:id/tasks` | One member's tasks |
| `GET` | `/api/manager/team/attendance` | Team attendance. Same `period` as above |
| `GET` | `/api/manager/queries` | Questions from the team |
| `PUT` | `/api/manager/queries/:id/reply` | Answers one |
| `GET` | `/api/manager/insights` | Numbers for the charts |

### Employee

| Method | Address | What it does |
|--------|---------|--------------|
| `GET` | `/api/employee/tasks` | Own tasks |
| `GET` | `/api/employee/tasks/:id` | One of them |
| `PUT` | `/api/employee/tasks/:id/status` | Changes its status |
| `GET` | `/api/employee/team` | The team |
| `GET` | `/api/employee/team/colleague/:id/tasks` | A colleague's tasks |
| `GET` | `/api/employee/queries` | Own questions |
| `POST` | `/api/employee/queries` | Asks the manager |
| `GET` | `/api/employee/chat` | Newest 50 team messages |
| `POST` | `/api/employee/chat` | Sends one |
| `DELETE` | `/api/employee/chat/:id` | Deletes it for yourself, or for everyone within 15 minutes |
| `GET` | `/api/employee/chat/:id/info` | Who has read it |

### Platform owner

| Method | Address | What it does |
|--------|---------|--------------|
| `POST` | `/api/owner/login` | Returns an owner token |
| `GET` | `/api/owner/organisations` | All companies |
| `GET` | `/api/owner/bills` | Bills waiting for payment |
| `POST` | `/api/owner/bills/:id/paid` | Confirms a payment, which starts the plan |

## Folders

```
backend/
  server.js      starts the server and the daily jobs
  app.js         connects the routes
  settings.js    reads and checks the settings
  middleware/    login check, role check, request limits
  routes/        one file per area of the API
  services/      rules shared by several routes
  tests/         API tests
frontend/        the pages, with shared code in js/ and css/
database/        tables, sample data, triggers and procedures, migrations
```

## Credits

WorkHive started as a two-person project by [PaariKarthikeyan](https://github.com/PaariKarthikeyan) and [Rithanya Sivabalakrishnan](https://github.com/RithanyaSivabalakrishnan).

- **Original implementation:** PaariKarthikeyan
- **Database design and feature planning:** both
- **Security, testing and reliability work (December 2026 onwards):** Rithanya Sivabalakrishnan

## License

No license has been chosen yet, so the usual copyright of the two authors applies.
