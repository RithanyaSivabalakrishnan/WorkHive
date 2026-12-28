-- Dashboard totals are now counted from the real tables. Run once, and only AFTER
-- reloading saas_pm_triggers.sql: the old triggers still write to this table.

DROP TABLE analytics_summary;
