import type {
  DBAdapter,
  DBTransactionAdapter,
  Where,
} from "@better-auth/core/db/adapter";

type AvatarGuard = (
  userId: string,
  image: string | null | undefined,
) => Promise<void>;

function avatarValue(value: unknown): string | null | undefined {
  if (value === undefined || value === null || typeof value === "string") {
    return value;
  }
  throw new TypeError("Invalid avatar image");
}

/**
 * Auth update hooks receive partial user data without the target ID. Guard at
 * the adapter boundary, where the actual target predicates are available.
 * Proposal pins remain conservative if a later auth write fails; database
 * triggers transfer them to the committed user and reject deletion races.
 */
function guardWrites(
  adapter: DBTransactionAdapter,
  guard: AvatarGuard,
): DBTransactionAdapter {
  async function targets(where: Where[]): Promise<string[]> {
    const ids: string[] = [];
    const pageSize = 100;
    for (let offset = 0; ; offset += pageSize) {
      const users = await adapter.findMany<{ id: string }>({
        model: "user",
        where,
        select: ["id"],
        sortBy: { field: "id", direction: "asc" },
        limit: pageSize,
        offset,
      });
      ids.push(...users.map((user) => user.id));
      if (users.length < pageSize) return ids;
    }
  }

  return {
    ...adapter,
    create: async (input) => {
      if (input.model !== "user" || input.data.image === undefined) {
        return adapter.create(input);
      }
      const providedId = input.data.id;
      const id =
        input.forceAllowId && typeof providedId === "string"
          ? providedId
          : crypto.randomUUID();
      await guard(id, avatarValue(input.data.image));
      return adapter.create({
        ...input,
        data: { ...input.data, id },
        forceAllowId: true,
      });
    },
    update: async (input) => {
      if (input.model !== "user" || input.update.image === undefined) {
        return adapter.update(input);
      }
      const ids = await targets(input.where);
      if (ids.length === 0) return null;
      const image = avatarValue(input.update.image);
      for (const id of ids) await guard(id, image);
      return adapter.update({
        ...input,
        where: [
          ...input.where,
          { field: "id", operator: "in", value: ids, connector: "AND" },
        ],
      });
    },
    updateMany: async (input) => {
      if (input.model !== "user" || input.update.image === undefined) {
        return adapter.updateMany(input);
      }
      const ids = await targets(input.where);
      if (ids.length === 0) return 0;
      const image = avatarValue(input.update.image);
      for (const id of ids) await guard(id, image);
      return adapter.updateMany({
        ...input,
        where: [
          ...input.where,
          { field: "id", operator: "in", value: ids, connector: "AND" },
        ],
      });
    },
  };
}

export function withAvatarReferenceGuard(
  adapter: DBAdapter,
  guard: AvatarGuard,
): DBAdapter {
  return {
    ...guardWrites(adapter, guard),
    transaction: (callback) =>
      adapter.transaction((transaction) =>
        callback(guardWrites(transaction, guard)),
      ),
  };
}
