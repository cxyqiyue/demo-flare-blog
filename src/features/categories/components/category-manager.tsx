import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpDown, Folder, Plus, Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { Input } from "@/components/ui/input";
import {
  FlareAdminHeader,
  FlareAdminPage,
  FlareAdminPanel,
  FlareAdminState,
  FlareAdminTools,
} from "@/features/theme/themes/flare/components/admin/page";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { createCategoryFn, deleteCategoryFn, updateCategoryFn } from "../api";
import { CATEGORY_DUPLICATE_NAME } from "../category-errors";
import { categoriesManageQueryOptions } from "../queries";

interface ManagedCategory {
  id: number;
  name: string;
  postCount: number;
}

type CategoryAction =
  | { type: "create"; name: string }
  | { type: "rename"; id: number; name: string }
  | { type: "delete"; id: number };

type CategoryDraft = { id: number | null; name: string };

export function CategoryManager({
  canManage = false,
}: {
  canManage?: boolean;
}) {
  const client = useQueryClient();
  const query = useQuery(categoriesManageQueryOptions);
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<CategoryDraft | null>(
    isFlare ? null : { id: null, name: "" },
  );
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "postCount">("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [deleting, setDeleting] = useState<ManagedCategory | null>(null);
  const mutation = useMutation({
    mutationFn: async (action: CategoryAction) => {
      if (!canManage) throw new Error(m.error_title());
      if (action.type === "delete") {
        return deleteCategoryFn({ data: { id: action.id } });
      }
      if (action.type === "rename") {
        return updateCategoryFn({ data: { id: action.id, name: action.name } });
      }
      const created = await createCategoryFn({ data: { name: action.name } });
      if (!created) throw new Error(m.editor_category_create_error());
      return created;
    },
    onSuccess: async (_result, action) => {
      if (action.type !== "delete" || draft?.id === action.id) {
        setDraft(isFlare ? null : { id: null, name: "" });
      }
      setDeleting(null);
      // The root key covers the manager, editor options and public projection.
      await Promise.all([
        client.invalidateQueries({ queryKey: ["categories"] }),
        client.invalidateQueries({ queryKey: ["posts"] }),
      ]);
    },
  });
  const allCategories = query.data ?? [];
  const categories = allCategories
    .filter(
      (category) =>
        // Keep the active editor reachable when search changes after a failed save.
        category.id === draft?.id ||
        category.name.toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => {
      const order =
        sortBy === "postCount"
          ? a.postCount - b.postCount
          : a.name.localeCompare(b.name);
      return (sortAsc ? order : -order) || a.id - b.id;
    });
  const error = mutation.isError ? (
    <p id={`${formId}-error`} role="alert" className="text-sm text-destructive">
      {mutation.error.message === CATEGORY_DUPLICATE_NAME
        ? m.admin_categories_duplicate_name()
        : mutation.error.message}
    </p>
  ) : null;

  function openDraft(category?: ManagedCategory) {
    if (mutation.isPending) return;
    mutation.reset();
    setDraft({ id: category?.id ?? null, name: category?.name ?? "" });
    // An already open create form can be reached again from the page header.
    nameInput.current?.focus();
  }

  const form =
    canManage && draft ? (
      <form
        className="space-y-3"
        aria-label={
          draft.id === null
            ? m.admin_categories_create()
            : m.admin_categories_rename()
        }
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.name.trim() || mutation.isPending) return;
          mutation.mutate(
            draft.id !== null
              ? { type: "rename", id: draft.id, name: draft.name.trim() }
              : { type: "create", name: draft.name.trim() },
          );
        }}
      >
        <label className="block min-w-0 space-y-2 text-sm" htmlFor={formId}>
          <span className="font-medium">{m.admin_categories_name_label()}</span>
          <Input
            ref={nameInput}
            id={formId}
            value={draft.name}
            maxLength={80}
            disabled={mutation.isPending}
            aria-invalid={mutation.isError && !deleting ? true : undefined}
            aria-describedby={
              mutation.isError && !deleting ? `${formId}-error` : undefined
            }
            onChange={(event) => {
              mutation.reset();
              setDraft({ ...draft, name: event.target.value });
            }}
            required
            autoFocus={isFlare || draft.id !== null}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={mutation.isPending || !draft.name.trim()}
          >
            {mutation.isPending && !deleting
              ? m.common_processing()
              : draft.id !== null
                ? m.admin_categories_save()
                : m.admin_categories_create()}
          </Button>
          {isFlare || draft.id !== null ? (
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => {
                mutation.reset();
                setDraft(isFlare ? null : { id: null, name: "" });
              }}
            >
              {m.common_cancel()}
            </Button>
          ) : null}
        </div>
        {!deleting ? error : null}
      </form>
    ) : null;

  const tools = (
    <>
      <div className="relative min-w-0 flex-1 basis-52 sm:max-w-sm">
        <Search
          size={16}
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          className="pl-9"
          value={search}
          type="search"
          aria-label={m.editor_category_search()}
          placeholder={m.editor_category_search()}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="flex max-w-full flex-wrap gap-2 sm:ml-auto">
        {(["name", "postCount"] as const).map((field) => (
          <Button
            key={field}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={sortBy === field}
            onClick={() => {
              setSortBy(field);
              setSortAsc(sortBy === field ? !sortAsc : field === "name");
            }}
          >
            <ArrowUpDown size={14} aria-hidden="true" />
            {field === "name" ? m.admin_categories_name_label() : m.nav_posts()}
            {sortBy === field ? (sortAsc ? " ↑" : " ↓") : ""}
          </Button>
        ))}
      </div>
    </>
  );

  const list = (
    <div aria-busy={query.isFetching}>
      {query.isError ? (
        isFlare ? (
          <FlareAdminState
            title={m.error_title()}
            error
            action={
              <Button
                type="button"
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {m.admin_categories_load_failed()}
              </Button>
            }
          />
        ) : (
          <div role="alert" className="space-y-2 py-6">
            <p className="text-sm text-destructive">{m.error_title()}</p>
            <Button
              type="button"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {m.admin_categories_load_failed()}
            </Button>
          </div>
        )
      ) : null}
      {query.isPending ? (
        isFlare ? (
          <FlareAdminState title={m.editor_category_loading()} busy />
        ) : (
          <p role="status" className="py-8 text-sm text-muted-foreground">
            {m.editor_category_loading()}
          </p>
        )
      ) : null}
      <ul
        aria-label={m.categories_title()}
        className={
          isFlare
            ? "grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3"
            : "divide-y divide-border/50"
        }
      >
        {categories.map((category) => (
          <li
            key={category.id}
            className={
              isFlare
                ? "flex min-w-0 flex-col gap-4 rounded-xl border border-border/60 p-4"
                : "flex min-w-0 flex-wrap items-center gap-3 py-4"
            }
          >
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-start gap-2">
                {isFlare ? (
                  <Folder
                    size={18}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-muted-foreground"
                  />
                ) : null}
                <h2 className="min-w-0 wrap-anywhere font-semibold">
                  {category.name}
                </h2>
              </div>
              <p className="mt-2 text-sm text-muted-foreground tabular-nums">
                {m.admin_categories_assigned_post_count({
                  count: category.postCount,
                })}
              </p>
            </div>
            {isFlare && draft?.id === category.id ? (
              form
            ) : canManage ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => openDraft(category)}
                >
                  {m.admin_categories_rename()}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className={
                    isFuwari
                      ? "text-red-700 dark:text-red-400"
                      : "text-destructive"
                  }
                  disabled={mutation.isPending}
                  onClick={() => {
                    mutation.reset();
                    setDeleting(category);
                  }}
                >
                  {m.admin_categories_delete()}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!query.isPending && !query.isError && !categories.length ? (
        isFlare ? (
          <FlareAdminState
            title={
              search.trim()
                ? m.admin_categories_no_match()
                : m.categories_empty()
            }
            action={
              search.trim() ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSearch("")}
                >
                  {m.tag_manager_clear_search()}
                </Button>
              ) : canManage && !draft ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openDraft()}
                >
                  {m.admin_categories_create()}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div
            role="status"
            className="space-y-3 py-8 text-center text-sm text-muted-foreground"
          >
            <p>
              {search.trim()
                ? m.admin_categories_no_match()
                : m.categories_empty()}
            </p>
            {search.trim() ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setSearch("")}
              >
                {m.tag_manager_clear_search()}
              </Button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );

  const confirmation = canManage ? (
    <ConfirmationModal
      isOpen={deleting !== null}
      onClose={() => {
        if (mutation.isPending) return;
        setDeleting(null);
        mutation.reset();
      }}
      onConfirm={() => {
        if (deleting && !mutation.isPending) {
          mutation.mutate({ type: "delete", id: deleting.id });
        }
      }}
      title={m.admin_categories_delete_title()}
      message={m.admin_categories_delete_message({
        name: deleting?.name ?? "",
        count: deleting?.postCount ?? 0,
      })}
      confirmLabel={m.admin_categories_delete_confirm()}
      isDanger
      isLoading={mutation.isPending}
    >
      {error}
    </ConfirmationModal>
  ) : null;

  if (isFlare) {
    return (
      <FlareAdminPage>
        <FlareAdminHeader
          title={m.admin_categories_title()}
          description={m.admin_categories_description()}
          count={query.data ? allCategories.length : "—"}
          actions={
            canManage ? (
              <Button
                type="button"
                disabled={mutation.isPending}
                onClick={() => openDraft()}
              >
                <Plus size={16} aria-hidden="true" />
                {m.admin_categories_create()}
              </Button>
            ) : undefined
          }
        />
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          {[
            { label: m.categories_title(), value: allCategories.length },
            {
              label: m.tag_manager_stat_active(),
              value: allCategories.filter((category) => category.postCount > 0)
                .length,
            },
            {
              label: m.tag_manager_stat_empty(),
              value: allCategories.filter(
                (category) => category.postCount === 0,
              ).length,
            },
          ].map((stat) => (
            <FlareAdminPanel key={stat.label}>
              <p className="text-sm text-muted-foreground">{stat.label}</p>
              <p className="mt-2 text-2xl font-bold tabular-nums">
                {query.data ? stat.value : "—"}
              </p>
            </FlareAdminPanel>
          ))}
        </div>
        <FlareAdminTools label={m.editor_category_search()}>
          {tools}
        </FlareAdminTools>
        {canManage && draft?.id === null ? (
          <FlareAdminPanel label={m.admin_categories_create()}>
            {form}
          </FlareAdminPanel>
        ) : null}
        <FlareAdminPanel label={m.categories_title()}>{list}</FlareAdminPanel>
        {confirmation}
      </FlareAdminPage>
    );
  }

  return (
    <section className="min-w-0 space-y-5">
      <header className={isFuwari ? "fuwari-card-base p-5 md:p-6" : undefined}>
        <h1
          className={
            isFuwari
              ? "text-xl font-bold fuwari-text-90"
              : "text-2xl font-semibold"
          }
        >
          {m.admin_categories_title()}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {m.admin_categories_description()}
        </p>
      </header>
      {canManage ? (
        <div
          className={
            isFuwari
              ? "fuwari-card-base p-5 md:p-6"
              : "rounded-2xl border border-border/60 bg-card p-5 md:p-6"
          }
        >
          {form}
        </div>
      ) : null}
      <div
        className={
          isFuwari
            ? "fuwari-card-base min-w-0 p-5 md:p-6"
            : "min-w-0 rounded-2xl border border-border/60 bg-card p-5 md:p-6"
        }
      >
        <div className="mb-4 flex min-w-0 flex-wrap items-center gap-3">
          {tools}
        </div>
        {list}
      </div>
      {confirmation}
    </section>
  );
}
