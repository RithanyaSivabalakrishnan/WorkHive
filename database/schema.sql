DROP DATABASE IF EXISTS saas_pm;
CREATE DATABASE saas_pm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE saas_pm;

-- ══════════════════════════════════════════════
--  1. TENANTS
-- ══════════════════════════════════════════════
CREATE TABLE tenants (
  tenant_id  INT          AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(150) NOT NULL,
  plan       ENUM('free','pro','ultra','enterprise') NOT NULL DEFAULT 'free',
  config     JSON,
  is_active  TINYINT(1)   NOT NULL DEFAULT 1,
  subscription_start  DATE,
  subscription_end    DATE,
  subscription_status ENUM('active','expired','trial') NOT NULL DEFAULT 'trial',
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  2. ROLES
--  Defines permissions per role (LM = Line Manager)
-- ══════════════════════════════════════════════
CREATE TABLE roles (
  role_id     INT          AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(50)  NOT NULL UNIQUE,   -- admin | manager | employee
  permissions JSON         NOT NULL           -- e.g. ["create_project","assign_task"]
) ENGINE=InnoDB;

-- Seed default roles immediately
INSERT INTO roles (name, permissions) VALUES
('admin',    '["create_project","delete_project","manage_users","manage_teams","view_billing","view_insights"]'),
('manager',  '["create_task","assign_task","view_team","reply_query","view_insights"]'),
('employee', '["view_tasks","update_task_status","raise_query","view_team"]');


-- ══════════════════════════════════════════════
--  3. USERS
-- ══════════════════════════════════════════════
CREATE TABLE users (
  user_id       INT           AUTO_INCREMENT PRIMARY KEY,
  tenant_id     INT           NOT NULL,
  role_id       INT           NOT NULL,
  first_name    VARCHAR(80)   NOT NULL,
  last_name     VARCHAR(80)   NOT NULL,
  email         VARCHAR(150)  NOT NULL UNIQUE,
  password_hash VARCHAR(255)  NOT NULL,
  secondary_email VARCHAR(150),
  phone         VARCHAR(20),
  two_factor_enabled TINYINT(1) NOT NULL DEFAULT 0,
  avatar_url         VARCHAR(500),
  bio                TEXT,
  department         VARCHAR(100),
  job_title          VARCHAR(100),
  location           VARCHAR(150),
  timezone           VARCHAR(80) DEFAULT 'Asia/Kolkata',
  date_of_birth      DATE,
  gender             ENUM('male','female','non_binary','prefer_not_to_say'),
  linkedin_url       VARCHAR(300),
  notification_email TINYINT(1)  NOT NULL DEFAULT 1,
  notification_sms   TINYINT(1)  NOT NULL DEFAULT 0,
  theme_preference   VARCHAR(10) NOT NULL DEFAULT 'system',
  is_active     TINYINT(1)    NOT NULL DEFAULT 1,
  token_version INT           NOT NULL DEFAULT 0,   -- raised to end all of the user's sessions
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (role_id)   REFERENCES roles(role_id)     ON DELETE RESTRICT,
  INDEX idx_users_tenant (tenant_id),
  INDEX idx_users_role   (role_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  3b. VERIFICATION CODES
--  The current emailed code per user and purpose
-- ══════════════════════════════════════════════
CREATE TABLE verification_codes (
  user_id           INT       NOT NULL,
  purpose           ENUM('login','reset_password','change_email') NOT NULL,
  code_hash         CHAR(64),                       -- HMAC-SHA256, never the code itself
  expires_at        DATETIME,
  attempts          TINYINT   NOT NULL DEFAULT 0,   -- tries used on the current code
  sent_count        TINYINT   NOT NULL DEFAULT 0,   -- codes sent in the current hour
  window_started_at DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id, purpose),
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  4. SUBSCRIPTIONS
--  One active subscription per tenant
-- ══════════════════════════════════════════════
CREATE TABLE subscriptions (
  id                   INT           AUTO_INCREMENT PRIMARY KEY,
  tenant_id            INT           NOT NULL,
  plan_type            VARCHAR(50)   NOT NULL DEFAULT 'free',
  subscription_plan    VARCHAR(100),
  subscription_status  ENUM('active','cancelled','past_due','trialing') NOT NULL DEFAULT 'active',
  current_period_start DATE,
  current_period_end   DATE,
  is_active            TINYINT(1)    NOT NULL DEFAULT 1,
  created_at           TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  INDEX idx_subscriptions_tenant (tenant_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  5. BILLING_SUMMARY
--  Monthly billing records issued to tenants
-- ══════════════════════════════════════════════
CREATE TABLE billing_summary (
  id              INT            AUTO_INCREMENT PRIMARY KEY,
  tenant_id       INT            NOT NULL,
  billing_period  VARCHAR(20)    NOT NULL,   -- e.g. "2026-03"
  period_start    TIMESTAMP      NULL DEFAULT CURRENT_TIMESTAMP,
  period_end      TIMESTAMP      NULL DEFAULT NULL,
  base_charge     DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  usage_charge    DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  storage_gb      DECIMAL(8,2)   NOT NULL DEFAULT 0.00,
  api_calls_used  INT            NOT NULL DEFAULT 0,
  total_due       DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
  status          ENUM('pending','paid','overdue') NOT NULL DEFAULT 'pending',
  created_at      TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  INDEX idx_billing_tenant (tenant_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  6. TEAMS
-- ══════════════════════════════════════════════
CREATE TABLE teams (
  team_id    INT          AUTO_INCREMENT PRIMARY KEY,
  tenant_id  INT          NOT NULL,
  team_name  VARCHAR(100) NOT NULL,
  manager_id INT          NOT NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id)  REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (manager_id) REFERENCES users(user_id)     ON DELETE RESTRICT,
  INDEX idx_teams_tenant  (tenant_id),
  INDEX idx_teams_manager (manager_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  7. TEAM MEMBERS (junction)
-- ══════════════════════════════════════════════
CREATE TABLE team_members (
  team_id     INT       NOT NULL,
  employee_id INT       NOT NULL,
  joined_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (team_id, employee_id),
  FOREIGN KEY (team_id)     REFERENCES teams(team_id) ON DELETE CASCADE,
  FOREIGN KEY (employee_id) REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_team_members_emp (employee_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  8. PROJECTS
-- ══════════════════════════════════════════════
CREATE TABLE projects (
  project_id    INT          AUTO_INCREMENT PRIMARY KEY,
  tenant_id     INT          NOT NULL,
  team_id       INT,                               -- NULL = no team assigned
  name          VARCHAR(150) NOT NULL,
  description   TEXT,
  type          VARCHAR(80),
  priority      ENUM('low','medium','high','critical') NOT NULL DEFAULT 'medium',
  status        ENUM('active','on_hold','completed','cancelled') NOT NULL DEFAULT 'active',
  start_date    DATE,
  end_date      DATE,
  est_end_date  DATE,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (team_id)   REFERENCES teams(team_id)     ON DELETE SET NULL,
  INDEX idx_projects_tenant   (tenant_id),
  INDEX idx_projects_team     (team_id),
  INDEX idx_projects_status   (status)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  9. TASKS
-- ══════════════════════════════════════════════
CREATE TABLE tasks (
  task_id        INT          AUTO_INCREMENT PRIMARY KEY,
  project_id     INT          NOT NULL,
  assigned_by    INT          NOT NULL,
  assigned_to    INT,
  name           VARCHAR(200) NOT NULL,
  description    TEXT,
  status         ENUM('pending','in_progress','completed') NOT NULL DEFAULT 'pending',
  priority       ENUM('low','medium','high','critical')    NOT NULL DEFAULT 'medium',
  deadline       DATE,
  completion_pct TINYINT      NOT NULL DEFAULT 0,
  completed_at   TIMESTAMP    NULL DEFAULT NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (project_id)  REFERENCES projects(project_id) ON DELETE CASCADE,
  FOREIGN KEY (assigned_by) REFERENCES users(user_id)       ON DELETE RESTRICT,
  FOREIGN KEY (assigned_to) REFERENCES users(user_id)       ON DELETE SET NULL,
  INDEX idx_tasks_project     (project_id),
  INDEX idx_tasks_assigned_to (assigned_to),
  INDEX idx_tasks_status      (status)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  10. PROJECT_FILES
--  Files uploaded to a project
-- ══════════════════════════════════════════════
CREATE TABLE project_files (
  id           INT           AUTO_INCREMENT PRIMARY KEY,
  project_id   INT           NOT NULL,
  uploaded_by  INT           NOT NULL,
  file_name    VARCHAR(255)  NOT NULL,
  file_path    VARCHAR(500)  NOT NULL,
  file_size    BIGINT        NOT NULL DEFAULT 0,   -- bytes
  uploaded_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (project_id)  REFERENCES projects(project_id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(user_id)       ON DELETE RESTRICT,
  INDEX idx_project_files_proj (project_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  11. TASK_FILES
--  Files uploaded to a task
-- ══════════════════════════════════════════════
CREATE TABLE task_files (
  id           INT           AUTO_INCREMENT PRIMARY KEY,
  task_id      INT           NOT NULL,
  uploaded_by  INT           NOT NULL,
  file_name    VARCHAR(255)  NOT NULL,
  file_path    VARCHAR(500)  NOT NULL,
  file_size    BIGINT        NOT NULL DEFAULT 0,
  uploaded_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (task_id)     REFERENCES tasks(task_id)  ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(user_id)  ON DELETE RESTRICT,
  INDEX idx_task_files_task (task_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  12. QUERIES
-- ══════════════════════════════════════════════
CREATE TABLE queries (
  id            INT           AUTO_INCREMENT PRIMARY KEY,
  tenant_id     INT           NOT NULL,
  employee_id   INT           NOT NULL,
  manager_id    INT           NOT NULL,
  subject       VARCHAR(200)  NOT NULL,
  message       TEXT          NOT NULL,
  reply         TEXT,
  is_answered   TINYINT(1)    NOT NULL DEFAULT 0,
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id)   REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (employee_id) REFERENCES users(user_id)     ON DELETE CASCADE,
  FOREIGN KEY (manager_id)  REFERENCES users(user_id)     ON DELETE CASCADE,
  INDEX idx_queries_employee (employee_id),
  INDEX idx_queries_manager  (manager_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  13. NOTIFICATIONS
-- ══════════════════════════════════════════════
CREATE TABLE notifications (
  id         INT           AUTO_INCREMENT PRIMARY KEY,
  user_id    INT           NOT NULL,
  type       VARCHAR(80)   NOT NULL,     -- task_assigned | query_replied | project_created
  title      VARCHAR(200)  NOT NULL,
  message    TEXT          NOT NULL,
  data       JSON,                       -- extra context (e.g. task_id, project_id)
  is_read    TINYINT(1)    NOT NULL DEFAULT 0,
  created_at TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_notifications_user   (user_id),
  INDEX idx_notifications_unread (user_id, is_read)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  14. ACTIVITY_LOGS
-- ══════════════════════════════════════════════
CREATE TABLE activity_logs (
  id          INT           AUTO_INCREMENT PRIMARY KEY,
  tenant_id   INT           NOT NULL,
  action      VARCHAR(80)   NOT NULL,
  entity_type VARCHAR(50)   NOT NULL,
  entity_id   INT           NOT NULL,
  actor_id    INT,
  created_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  INDEX idx_logs_tenant (tenant_id),
  INDEX idx_logs_entity (entity_type, entity_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  15. USER_PERFORMANCE_METRICS
-- ══════════════════════════════════════════════
CREATE TABLE user_performance_metrics (
  id                   INT           AUTO_INCREMENT PRIMARY KEY,
  user_id              INT           NOT NULL,
  period               VARCHAR(20)   NOT NULL,   -- e.g. "2026-03"
  tasks_completed      INT           NOT NULL DEFAULT 0,
  avg_completion_days  DECIMAL(5,2)  NOT NULL DEFAULT 0.00,
  performance_score    DECIMAL(5,2)  NOT NULL DEFAULT 0.00,
  updated_at           TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  UNIQUE KEY uq_perf_user_period (user_id, period),
  INDEX idx_perf_user (user_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  16. TENANT_METRICS
-- ══════════════════════════════════════════════
CREATE TABLE tenant_metrics (
  id             INT     AUTO_INCREMENT PRIMARY KEY,
  tenant_id      INT     NOT NULL,
  period         VARCHAR(20) NOT NULL,
  total_tasks    INT     NOT NULL DEFAULT 0,
  total_projects INT     NOT NULL DEFAULT 0,
  active_users   INT     NOT NULL DEFAULT 0,
  tasks_completed INT    NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  UNIQUE KEY uq_metrics_tenant_period (tenant_id, period)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  17. MONTHLY_REPORTS
-- ══════════════════════════════════════════════
CREATE TABLE monthly_reports (
  id                INT           AUTO_INCREMENT PRIMARY KEY,
  tenant_id         INT           NOT NULL,
  month             VARCHAR(20)   NOT NULL,   -- e.g. "2026-03"
  total_tasks       INT           NOT NULL DEFAULT 0,
  active_projects   INT           NOT NULL DEFAULT 0,
  completion_rate   DECIMAL(5,2)  NOT NULL DEFAULT 0.00,
  total_productivity DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  created_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  UNIQUE KEY uq_report_tenant_month (tenant_id, month),
  INDEX idx_reports_tenant (tenant_id)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  18. ANALYTICS_SUMMARY (ETL target)
-- ══════════════════════════════════════════════
CREATE TABLE analytics_summary (
  tenant_id         INT  NOT NULL PRIMARY KEY,
  total_projects    INT  NOT NULL DEFAULT 0,
  active_projects   INT  NOT NULL DEFAULT 0,
  total_tasks       INT  NOT NULL DEFAULT 0,
  completed_tasks   INT  NOT NULL DEFAULT 0,
  pending_tasks     INT  NOT NULL DEFAULT 0,
  inprogress_tasks  INT  NOT NULL DEFAULT 0,
  total_teams       INT  NOT NULL DEFAULT 0,
  total_employees   INT  NOT NULL DEFAULT 0,
  updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS team_messages (
  message_id   INT           AUTO_INCREMENT PRIMARY KEY,
  team_id      INT           NOT NULL,
  sender_id    INT           NOT NULL,
  reply_to_id  INT           DEFAULT NULL,
  message      TEXT          NOT NULL,
  is_deleted   TINYINT(1)    DEFAULT 0,
  created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (team_id)   REFERENCES teams(team_id)   ON DELETE CASCADE,
  FOREIGN KEY (sender_id) REFERENCES users(user_id)   ON DELETE CASCADE,
  FOREIGN KEY (reply_to_id) REFERENCES team_messages(message_id) ON DELETE SET NULL,
  INDEX idx_msgs_team (team_id),
  INDEX idx_msgs_created (created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS team_message_reads (
  message_id INT NOT NULL,
  user_id INT NOT NULL,
  read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (message_id, user_id),
  FOREIGN KEY (message_id) REFERENCES team_messages(message_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS team_message_deletions (
  message_id INT NOT NULL,
  user_id INT NOT NULL,
  deleted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (message_id, user_id),
  FOREIGN KEY (message_id) REFERENCES team_messages(message_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  20. ATTENDANCE
--  Daily attendance tracking per employee
-- ══════════════════════════════════════════════
CREATE TABLE attendance (
  id           INT           AUTO_INCREMENT PRIMARY KEY,
  user_id      INT           NOT NULL,
  tenant_id    INT           NOT NULL,
  date         DATE          NOT NULL,
  clock_in     DATETIME      NULL,
  clock_out    DATETIME      NULL,
  status       ENUM('present','absent','half_day','late','on_leave') NOT NULL DEFAULT 'present',
  notes        VARCHAR(255)  NULL,
  created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id)   REFERENCES users(user_id)     ON DELETE CASCADE,
  FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id)  ON DELETE CASCADE,
  UNIQUE KEY uq_attendance_user_date (user_id, date),
  INDEX idx_attendance_tenant (tenant_id),
  INDEX idx_attendance_date   (date)
) ENGINE=InnoDB;


-- ══════════════════════════════════════════════
--  21. LEAVE_REQUESTS
--  Employee leave application workflow
-- ══════════════════════════════════════════════
CREATE TABLE leave_requests (
  id              INT           AUTO_INCREMENT PRIMARY KEY,
  user_id         INT           NOT NULL,
  tenant_id       INT           NOT NULL,
  leave_type      ENUM('sick','casual','earned','unpaid','maternity','paternity','compensatory') NOT NULL,
  start_date      DATE          NOT NULL,
  end_date        DATE          NOT NULL,
  total_days      DECIMAL(3,1)  NOT NULL DEFAULT 1.0,
  reason          TEXT          NOT NULL,
  status          ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  approved_by     INT           NULL,
  reviewed_at     TIMESTAMP     NULL,
  admin_remarks   VARCHAR(500)  NULL,
  created_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id)     REFERENCES users(user_id)    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id)   REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (approved_by) REFERENCES users(user_id)    ON DELETE SET NULL,
  INDEX idx_leave_user   (user_id),
  INDEX idx_leave_tenant (tenant_id),
  INDEX idx_leave_status (status)
) ENGINE=InnoDB;


-- Verify all 24 tables
SHOW TABLES;
