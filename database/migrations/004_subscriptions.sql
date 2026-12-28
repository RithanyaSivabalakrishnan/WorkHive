-- Paid plans now start when their bill is paid. Keeps companies and bills. Run once.
-- New databases get this from schema.sql.

ALTER TABLE billing_summary
  ADD COLUMN plan          ENUM('pro','ultra','enterprise') NULL AFTER billing_period,
  ADD COLUMN billing_cycle ENUM('monthly','annual','lifetime') NULL AFTER plan,
  MODIFY COLUMN period_start DATE NULL,
  MODIFY COLUMN period_end   DATE NULL,
  MODIFY COLUMN status ENUM('pending','paid','overdue','cancelled') NOT NULL DEFAULT 'pending';

-- The old start date was only the moment the row was saved, not a billing period
UPDATE billing_summary SET period_start = NULL WHERE period_end IS NULL;

-- The status is now worked out from the end date, so it cannot be out of step with it
ALTER TABLE tenants
  ADD COLUMN billing_cycle ENUM('monthly','annual','lifetime') NULL AFTER plan,
  DROP COLUMN subscription_status;

-- Existing paid companies keep their plan; those without an end date get 30 days
UPDATE tenants SET billing_cycle = 'monthly' WHERE plan <> 'free';
UPDATE tenants SET subscription_end = CURDATE() + INTERVAL 30 DAY WHERE plan <> 'free' AND subscription_end IS NULL;
UPDATE tenants SET subscription_end = NULL WHERE plan = 'free';

-- A second copy of the same information, which disagreed with tenants
DROP TABLE subscriptions;
