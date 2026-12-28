-- For databases created before verification codes had their own table.
-- Keeps all data. Run once. New databases get this from schema.sql.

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

ALTER TABLE users
  DROP COLUMN reset_token,
  DROP COLUMN reset_token_expiry;
