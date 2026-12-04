import { env } from "cloudflare:workers";
import { connectionStoreCases } from "./store-cases";

// Linux CI only: actual Worker D1 transactions, crypto and concurrently submitted claims.
// migrations/0039 is applied by tests/apply-migrations.ts through the existing Worker config.
connectionStoreCases(() => ({ binding: env.DB }));
