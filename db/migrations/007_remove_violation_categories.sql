-- Categories are not part of the current violation-management model.
ALTER TABLE violation_types DROP COLUMN IF EXISTS category;
