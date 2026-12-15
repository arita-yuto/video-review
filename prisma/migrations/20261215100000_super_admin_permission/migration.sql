-- The built-in admin role holds the admin screens through super:admin.
UPDATE "Role"
SET "permissions" = array_append("permissions", 'super:admin')
WHERE "name" = 'admin' AND NOT ('super:admin' = ANY("permissions"));
