import { env } from "cloudflare:workers";
import { connectionStoreCases } from "./store-cases";

// Linux CI only: actual Worker D1 transactions, crypto and concurrently submitted claims.
// All migrations, including the default-off article automation policy, are applied
// by tests/apply-migrations.ts through the existing Worker config.
connectionStoreCases(() => ({ binding: env.DB }));
