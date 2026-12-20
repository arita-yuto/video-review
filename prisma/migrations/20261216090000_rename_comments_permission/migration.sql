-- The permission to edit and remove other people's comments is named comments:manage.
UPDATE "Role"
SET "permissions" = array_replace("permissions", 'admin:access', 'comments:manage')
WHERE 'admin:access' = ANY("permissions");
