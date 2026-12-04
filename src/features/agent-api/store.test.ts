import { createNodeD1 } from "tests/node-d1";
import { connectionStoreCases } from "./store-cases";

connectionStoreCases(() => {
  const fixture = createNodeD1();
  // D1 serializes whole batches. Node's async fixture needs the same transaction boundary.
  let pending: Promise<unknown> = Promise.resolve();
  const binding = {
    ...fixture.binding,
    batch: (statements: D1PreparedStatement[]) => {
      const result = pending.then(() => fixture.binding.batch(statements));
      pending = result.catch(() => {});
      return result;
    },
  } as D1Database;
  return { binding, close: fixture.close };
});
