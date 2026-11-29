import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { Input } from "@/components/ui/input";
import { m } from "@/paraglide/messages";
import { createCategoryFn, deleteCategoryFn, updateCategoryFn } from "../api";
import { CATEGORY_DUPLICATE_NAME } from "../category-errors";
import { categoriesQueryOptions } from "../queries";

export function CategoryManager() {
  const client = useQueryClient();
  const query = useQuery(categoriesQueryOptions);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<{
    id: number;
    name: string;
    postCount: number;
  } | null>(null);
  const mutation = useMutation({
    mutationFn: async (action: "save" | "delete") => {
      if (action === "delete" && deleting)
        await deleteCategoryFn({ data: { id: deleting.id } });
      else if (editing) await updateCategoryFn({ data: { id: editing, name } });
      else await createCategoryFn({ data: { name } });
    },
    onSuccess: async () => {
      setName("");
      setEditing(null);
      setDeleting(null);
      await client.invalidateQueries({ queryKey: ["categories"] });
      await client.invalidateQueries({ queryKey: ["posts"] });
    },
  });
  return (
    <section className="space-y-4 rounded-2xl border border-border/60 bg-card p-5 md:p-6">
      <h2 className="text-xl font-semibold">{m.admin_categories_title()}</h2>
      <p className="text-sm text-muted-foreground">
        {m.admin_categories_description()}
      </p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate("save");
        }}
      >
        <label className="min-w-0 flex-1 space-y-2 text-sm">
          <span>{m.admin_categories_name_label()}</span>
          <Input
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <Button type="submit" disabled={mutation.isPending || !name.trim()}>
          {editing ? m.admin_categories_save() : m.admin_categories_create()}
        </Button>
        {editing ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setEditing(null);
              setName("");
            }}
          >
            {m.common_cancel()}
          </Button>
        ) : null}
      </form>
      {mutation.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {mutation.error.message === CATEGORY_DUPLICATE_NAME
            ? m.admin_categories_duplicate_name()
            : mutation.error.message}
        </p>
      ) : null}
      {query.isError ? (
        <Button variant="outline" onClick={() => query.refetch()}>
          {m.admin_categories_load_failed()}
        </Button>
      ) : (
        <ul className="divide-y divide-border/50">
          {query.data?.map((category) => (
            <li
              key={category.id}
              className="flex flex-wrap items-center gap-3 py-3"
            >
              <span className="min-w-0 flex-1 break-words">
                {category.name}{" "}
                <span className="text-xs text-muted-foreground">
                  {m.admin_categories_public_post_count({
                    count: category.postCount,
                  })}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => {
                  setEditing(category.id);
                  setName(category.name);
                }}
              >
                {m.admin_categories_rename()}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={mutation.isPending}
                onClick={() => setDeleting(category)}
              >
                {m.admin_categories_delete()}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmationModal
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          await mutation.mutateAsync("delete");
        }}
        title={m.admin_categories_delete_title()}
        message={m.admin_categories_delete_message({
          name: deleting?.name ?? "",
          count: deleting?.postCount ?? 0,
        })}
        confirmLabel={m.admin_categories_delete_confirm()}
        isLoading={mutation.isPending}
      />
    </section>
  );
}
