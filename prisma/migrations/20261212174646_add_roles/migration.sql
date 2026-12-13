-- CreateTable
CREATE TABLE "Role" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],
    "allFolders" BOOLEAN NOT NULL DEFAULT true,
    "folders" TEXT[],
    "exactFolders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_RoleToUser" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_RoleToUser_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");

-- CreateIndex
CREATE INDEX "_RoleToUser_B_index" ON "_RoleToUser"("B");

-- AddForeignKey
ALTER TABLE "_RoleToUser" ADD CONSTRAINT "_RoleToUser_A_fkey" FOREIGN KEY ("A") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_RoleToUser" ADD CONSTRAINT "_RoleToUser_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The built-in roles.
INSERT INTO "Role" ("id","name","permissions","allFolders","folders") VALUES
  (gen_random_uuid(), 'admin',  ARRAY['videos:review','team:use','videos:manage','admin:access'], true,  '{}'),
  (gen_random_uuid(), 'viewer', ARRAY['videos:review','team:use'],                                true,  '{}'),
  (gen_random_uuid(), 'guest',  ARRAY['videos:review'],                                           false, '{}');

-- Every existing user gets the role named by its "role" column.
INSERT INTO "_RoleToUser" ("A","B")
SELECT r."id", u."id" FROM "User" u JOIN "Role" r ON r."name" = u."role";

-- A user whose "role" names no built-in role gets viewer, the column's default.
INSERT INTO "_RoleToUser" ("A","B")
SELECT r."id", u."id" FROM "User" u JOIN "Role" r ON r."name" = 'viewer'
WHERE NOT EXISTS (SELECT 1 FROM "_RoleToUser" x WHERE x."B" = u."id");
