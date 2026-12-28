-- Lets the server end a user's sessions. Keeps all data. Run once.
-- New databases get this from schema.sql.

ALTER TABLE users
  ADD COLUMN token_version INT NOT NULL DEFAULT 0 AFTER is_active;
