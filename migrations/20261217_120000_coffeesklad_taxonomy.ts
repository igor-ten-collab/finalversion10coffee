import { sql } from "@payloadcms/db-postgres"
import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres"

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "product_types" ADD COLUMN IF NOT EXISTS "coffeesklad_group_id" integer;
    ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "coffeesklad_group_id" integer;
    CREATE UNIQUE INDEX IF NOT EXISTS "product_types_coffeesklad_group_id_unique"
      ON "product_types" ("coffeesklad_group_id");
    CREATE UNIQUE INDEX IF NOT EXISTS "categories_coffeesklad_group_id_unique"
      ON "categories" ("coffeesklad_group_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "product_types_coffeesklad_group_id_unique";
    DROP INDEX IF EXISTS "categories_coffeesklad_group_id_unique";
    ALTER TABLE "product_types" DROP COLUMN IF EXISTS "coffeesklad_group_id";
    ALTER TABLE "categories" DROP COLUMN IF EXISTS "coffeesklad_group_id";
  `)
}
