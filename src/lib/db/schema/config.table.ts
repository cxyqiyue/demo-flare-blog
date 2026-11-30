import { sql } from "drizzle-orm";
import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { SystemConfig } from "@/features/config/config.schema";
import { id, updatedAt } from "./helper";

export const SystemConfigTable = sqliteTable(
  "system_config",
  {
    id,
    configJson: text("config_json", { mode: "json" }).$type<SystemConfig>(),
    version: integer("version").notNull().default(0),
    cdnPurgeGeneration: integer("cdn_purge_generation").notNull().default(0),
    cdnPurgeCompletedGeneration: integer("cdn_purge_completed_generation")
      .notNull()
      .default(0),
    updatedAt,
  },
  () => [uniqueIndex("system_config_singleton_idx").on(sql`1`)],
);
