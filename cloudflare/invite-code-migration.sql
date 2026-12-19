-- NOVADECK migration: retain generated invitation codes for the admin active-code list.
-- Run this once against the existing novadeck-db D1 database before deploying the updated Worker.
ALTER TABLE invites ADD COLUMN code_value TEXT;
