import type { DBAdapter } from "@better-auth/core/db/adapter";
import { describe, expect, it, vi } from "vitest";
import { withAvatarReferenceGuard } from "./avatar-reference-adapter";

function fixture() {
  const adapter = {
    id: "fixture",
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    findMany: vi.fn(async () => [{ id: "target-user" }]),
    update: vi.fn(async () => ({ id: "target-user" })),
    updateMany: vi.fn(async () => 1),
    transaction: vi.fn(
      async (callback: (transaction: DBAdapter) => Promise<unknown>) =>
        callback(adapter),
    ),
  } as unknown as DBAdapter;
  const guard = vi.fn(
    async (_id: string, _image: string | null | undefined) => {},
  );
  return { adapter, guard, guarded: withAvatarReferenceGuard(adapter, guard) };
}

describe("auth avatar reference adapter", () => {
  it("allocates and forces the exact guarded ID for an OAuth user without an ID", async () => {
    const { guarded, guard, adapter } = fixture();
    await guarded.create({
      model: "user",
      data: { image: "/images/avatar.png" },
    });
    const id = guard.mock.calls[0]?.[0];
    expect(id).toEqual(expect.any(String));
    expect(id).not.toBe("");
    expect(adapter.create).toHaveBeenCalledWith({
      model: "user",
      data: { id, image: "/images/avatar.png" },
      forceAllowId: true,
    });
  });

  it("keeps an explicitly allowed user ID", async () => {
    const { guarded, guard } = fixture();
    await guarded.create({
      model: "user",
      data: { id: "oauth-user", image: "/images/avatar.png" },
      forceAllowId: true,
    });
    expect(guard).toHaveBeenCalledWith("oauth-user", "/images/avatar.png");
  });

  it("uses the predicate target when a partial update has no user ID", async () => {
    const { guarded, guard, adapter } = fixture();
    const where = [{ field: "email", value: "person@example.com" }];
    await guarded.update({
      model: "user",
      where,
      update: { image: "/images/new.png" },
    });
    expect(guard).toHaveBeenCalledWith("target-user", "/images/new.png");
    expect(adapter.update).toHaveBeenCalledWith({
      model: "user",
      where: [
        ...where,
        {
          field: "id",
          operator: "in",
          value: ["target-user"],
          connector: "AND",
        },
      ],
      update: { image: "/images/new.png" },
    });
  });

  it("guards all targets in a paginated bulk image clear", async () => {
    const { guarded, guard, adapter } = fixture();
    vi.mocked(adapter.findMany)
      .mockResolvedValueOnce(
        Array.from({ length: 100 }, (_, id) => ({ id: `user-${id}` })),
      )
      .mockResolvedValueOnce([{ id: "last-user" }]);
    await guarded.updateMany({
      model: "user",
      where: [],
      update: { image: null },
    });
    expect(guard).toHaveBeenCalledTimes(101);
    expect(guard).toHaveBeenLastCalledWith("last-user", null);
    expect(adapter.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 100 }),
    );
    expect(adapter.updateMany).toHaveBeenCalledOnce();
  });

  it("does not write or guard nonexistent targets", async () => {
    const { guarded, guard, adapter } = fixture();
    vi.mocked(adapter.findMany).mockResolvedValue([]);
    expect(
      await guarded.update({
        model: "user",
        where: [],
        update: { image: null },
      }),
    ).toBeNull();
    expect(
      await guarded.updateMany({
        model: "user",
        where: [],
        update: { image: null },
      }),
    ).toBe(0);
    expect(guard).not.toHaveBeenCalled();
    expect(adapter.update).not.toHaveBeenCalled();
    expect(adapter.updateMany).not.toHaveBeenCalled();
  });

  it("blocks the auth write when deletion already owns the media", async () => {
    const { guarded, guard, adapter } = fixture();
    guard.mockRejectedValue(new Error("MEDIA_DELETE_RESERVED"));
    await expect(
      guarded.update({
        model: "user",
        where: [],
        update: { image: "/images/reserved.png" },
      }),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
    expect(adapter.update).not.toHaveBeenCalled();
    await expect(
      guarded.create({
        model: "user",
        data: { image: "/images/reserved.png" },
      }),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it("leaves non-image and other-model writes unchanged", async () => {
    const { guarded, guard, adapter } = fixture();
    await guarded.update({
      model: "user",
      where: [],
      update: { name: "Renamed" },
    });
    await guarded.create({ model: "user", data: { name: "New" } });
    await guarded.updateMany({
      model: "account",
      where: [],
      update: { image: "opaque" },
    });
    expect(guard).not.toHaveBeenCalled();
    expect(adapter.findMany).not.toHaveBeenCalled();
  });

  it("keeps avatar protection inside auth transactions", async () => {
    const { guarded, guard } = fixture();
    await guarded.transaction((transaction) =>
      transaction.update({
        model: "user",
        where: [],
        update: { image: "/images/transaction.png" },
      }),
    );
    expect(guard).toHaveBeenCalledWith(
      "target-user",
      "/images/transaction.png",
    );
  });
});
