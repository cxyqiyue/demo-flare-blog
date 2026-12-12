import { AvatarImage } from "@/components/ui/avatar-image";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Loader2, ShieldAlert, ShieldCheck, UserX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AdminPagination } from "@/components/admin/admin-pagination";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { FlareAdminState } from "@/features/theme/themes/flare/components/admin/page";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { useAdminUsers } from "../../hooks/use-users";
import { adminUsersQuery } from "../../queries";
import type { UserAdminItem } from "../../users.schema";

interface UserManagementTableProps {
  search?: string;
  page?: number;
}

const PAGE_SIZE = 20;
const routeApi = getRouteApi("/admin/users/");

export const UserManagementTable = ({
  search,
  page = 1,
}: UserManagementTableProps) => {
  const navigate = routeApi.useNavigate();
  const {
    data: response,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery(
    adminUsersQuery({
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      search,
    }),
  );

  if (isFuwari) {
    return <FuwariUserManagementTable search={search} page={page} />;
  }

  if (isFlare && isLoading)
    return <FlareAdminState busy title={m.media_grid_loading()} />;
  if (isFlare && !response)
    return (
      <FlareAdminState
        error
        title={m.users_admin_load_fail()}
        action={
          <Button
            variant="outline"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {m.error_retry()}
          </Button>
        }
      />
    );

  if (isLoading) {
    return (
      <div className="py-24 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if ((!isFlare && isError) || !response) {
    return (
      <div className="py-24 flex flex-col items-center justify-center text-muted-foreground font-serif italic gap-4 border-t border-border">
        <ShieldAlert size={40} strokeWidth={1} className="opacity-30" />
        <p>{m.users_admin_load_fail()}</p>
      </div>
    );
  }

  if (response.items.length === 0) {
    return (
      <>
        {isFlare ? (
          <FlareAdminState
            error={isError}
            busy={isFetching}
            title={isError ? m.users_admin_load_fail() : m.users_empty()}
            action={
              <Button
                variant="outline"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                {m.error_retry()}
              </Button>
            }
          />
        ) : (
          <div className="py-24 text-center text-muted-foreground">
            <p>{m.users_empty()}</p>
          </div>
        )}
        <AdminPagination
          currentPage={page}
          totalPages={Math.ceil(response.total / PAGE_SIZE)}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={0}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </>
    );
  }

  const totalPages = Math.ceil(response.total / PAGE_SIZE);

  if (isFlare) {
    return (
      <div className="space-y-5">
        <div className="flare-admin-batch-bar flex min-w-0 flex-wrap text-sm text-muted-foreground">
          {m.admin_items_count({ count: response.total })}
        </div>
        {isError ? (
          <FlareAdminState
            error
            title={m.users_admin_load_fail()}
            action={
              <Button
                variant="outline"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                {m.error_retry()}
              </Button>
            }
          />
        ) : null}
        <div className="flare-admin-list" aria-busy={isFetching}>
          {response.items.map((item) => (
            <UserRow key={item.id} item={item} actor={response.currentUser} />
          ))}
        </div>
        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* List Header (Desktop) */}
      <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-2 border-b border-border/30 items-center bg-muted/5">
        <div className="col-span-3 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_user()}
        </div>
        <div className="col-span-2 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_role()}
        </div>
        <div className="col-span-2 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_status()}
        </div>
        <div className="col-span-1 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_comments()}
        </div>
        <div className="col-span-2 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_joined()}
        </div>
        <div className="col-span-2 text-right text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.users_th_actions()}
        </div>
      </div>

      {/* Items List */}
      <div className="divide-y divide-border/30">
        {response.items.map((item) => (
          <UserRow key={item.id} item={item} actor={response.currentUser} />
        ))}
      </div>

      {/* Pagination */}
      <div className="pt-12 px-2 border-t border-border/30">
        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(newPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: newPage,
              })) as never,
            })
          }
        />
      </div>
    </div>
  );
};

// ============ Row ============

const UserRow = ({
  item,
  actor,
}: {
  item: UserAdminItem;
  actor: { id: string; isSuperAdmin: boolean };
}) => {
  const isSelf = item.id === actor.id;
  const actorIsSuper = actor.isSuperAdmin;

  const canManage =
    !item.isSuperAdmin && (actorIsSuper || item.role !== "admin");

  const [isOpen, setIsOpen] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [showBanModal, setShowBanModal] = useState(false);
  const [showUnbanModal, setShowUnbanModal] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { setRole, ban, unban, isSettingRole, isBanning, isUnbanning } =
    useAdminUsers();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const isLoading = isSettingRole || isBanning || isUnbanning;
  const isAdmin = item.role === "admin";
  const isBanned = item.banned;

  return (
    <div
      ref={menuRef}
      className={
        isFlare
          ? "flare-admin-list-row"
          : "group transition-all duration-500 hover:bg-muted/10"
      }
    >
      {isFlare ? (
        <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(12rem,0.8fr)_auto] xl:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary">
              {item.image ? (
                <AvatarImage
                  src={item.image}
                  name={item.name}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                item.name.slice(0, 1) || "?"
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold [overflow-wrap:anywhere]">
                {item.name}
                {isSelf ? (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    ({m.users_self()})
                  </span>
                ) : null}
              </p>
              <p className="break-all text-sm text-muted-foreground">
                {item.email}
              </p>
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap gap-2 text-sm xl:max-w-80">
            <span className="rounded-lg bg-muted px-2 py-1">
              {item.isSuperAdmin
                ? m.users_role_super()
                : isAdmin
                  ? m.users_role_admin()
                  : m.users_role_user()}
            </span>
            <span
              className={`rounded-lg px-2 py-1 ${isBanned ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}
            >
              {isBanned ? m.users_status_banned() : m.users_status_active()}
            </span>
            <span className="px-2 py-1 text-muted-foreground">
              {m.users_mobile_comments({ count: item.totalComments })}
            </span>
            <span className="px-2 py-1 text-muted-foreground">
              {formatDate(item.createdAt)}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap justify-start gap-2 border-t border-border/50 pt-3 sm:justify-end xl:border-0 xl:pt-0">
            {canManage ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isLoading}
                  onClick={() => setShowRoleModal(true)}
                >
                  {isAdmin
                    ? m.users_action_set_user()
                    : m.users_action_set_admin()}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isLoading}
                  onClick={() =>
                    isBanned ? setShowUnbanModal(true) : setShowBanModal(true)
                  }
                  className={isBanned ? "" : "text-destructive"}
                >
                  {isBanned ? m.users_action_unban() : m.users_action_ban()}
                </Button>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">
                {m.users_protected()}
              </span>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Desktop Row */}
          <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-6 items-center hover:bg-accent/5 transition-colors">
            <div className="col-span-3 flex items-center gap-3 overflow-hidden min-w-0">
              <div className="w-8 h-8 rounded-none bg-muted/20 flex items-center justify-center border border-border/30 shrink-0">
                {item.image ? (
                  <AvatarImage
                    src={item.image}
                    name={item.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[10px] font-mono">
                    {item.name.slice(0, 1) || "?"}
                  </span>
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-serif font-medium truncate">
                  {item.name}
                  {isSelf && (
                    <span className="ml-2 text-[9px] font-mono text-muted-foreground">
                      ({m.users_self()})
                    </span>
                  )}
                </div>
                <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-widest truncate">
                  {item.email}
                </div>
              </div>
            </div>

            <div className="col-span-2">
              <RoleBadge isSuperAdmin={item.isSuperAdmin} isAdmin={isAdmin} />
            </div>

            <div className="col-span-2">
              <StatusBadge isBanned={isBanned} />
            </div>

            <div className="col-span-1 text-xs font-mono text-muted-foreground">
              {item.totalComments}
            </div>

            <div className="col-span-2 text-[10px] font-mono text-muted-foreground">
              {formatDate(item.createdAt).split(" ")[0]}
            </div>

            <div className="col-span-2 flex justify-end">
              <RowActions
                item={item}
                canManage={canManage}
                isOpen={isOpen}
                setIsOpen={setIsOpen}
                onRole={() => {
                  setIsOpen(false);
                  setShowRoleModal(true);
                }}
                onBan={() => {
                  setIsOpen(false);
                  setShowBanModal(true);
                }}
                onUnban={() => {
                  setIsOpen(false);
                  setShowUnbanModal(true);
                }}
                isLoading={isLoading}
              />
            </div>
          </div>

          {/* Mobile Row */}
          <div className="md:hidden p-6 space-y-4">
            <div className="flex justify-between items-start">
              <div className="flex items-center gap-4">
                <div className="w-8 h-8 rounded-none bg-muted flex items-center justify-center border border-border shrink-0">
                  {item.image ? (
                    <AvatarImage
                      src={item.image}
                      name={item.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[10px] font-mono">
                      {item.name.slice(0, 1) || "?"}
                    </span>
                  )}
                </div>
                <div>
                  <div className="text-xs font-bold font-serif tracking-tight">
                    {item.name}
                  </div>
                  <div className="text-[9px] font-mono text-muted-foreground uppercase">
                    {item.email}
                  </div>
                </div>
              </div>
              <StatusBadge isBanned={isBanned} />
            </div>

            <div className="flex items-center gap-3 text-[10px] font-mono text-muted-foreground">
              <RoleBadge isSuperAdmin={item.isSuperAdmin} isAdmin={isAdmin} />
              <span>·</span>
              <span>
                {m.users_mobile_comments({ count: item.totalComments })}
              </span>
              <span>·</span>
              <span>{formatDate(item.createdAt).split(" ")[0]}</span>
            </div>

            <div className="flex justify-end pt-4 border-t border-border/30">
              <RowActions
                item={item}
                canManage={canManage}
                isOpen={isOpen}
                setIsOpen={setIsOpen}
                onRole={() => {
                  setIsOpen(false);
                  setShowRoleModal(true);
                }}
                onBan={() => {
                  setIsOpen(false);
                  setShowBanModal(true);
                }}
                onUnban={() => {
                  setIsOpen(false);
                  setShowUnbanModal(true);
                }}
                isLoading={isLoading}
              />
            </div>
          </div>
        </>
      )}

      {/* Role Modal */}
      <ConfirmationModal
        isOpen={showRoleModal}
        onClose={() => setShowRoleModal(false)}
        onConfirm={() => {
          setRole(
            {
              data: {
                userId: item.id,
                role: isAdmin ? "user" : "admin",
              },
            },
            { onSuccess: () => setShowRoleModal(false) },
          );
        }}
        title={isAdmin ? m.users_set_user_title() : m.users_set_admin_title()}
        message={
          isAdmin
            ? m.users_set_user_message({ name: item.name })
            : m.users_set_admin_message({ name: item.name })
        }
        confirmLabel={m.users_set_role_confirm()}
        isLoading={isSettingRole}
      />

      {/* Ban Modal */}
      <BanModal
        isOpen={showBanModal}
        onClose={() => setShowBanModal(false)}
        onConfirm={(reason) => {
          ban(
            { data: { userId: item.id, reason } },
            { onSuccess: () => setShowBanModal(false) },
          );
        }}
        isLoading={isBanning}
        userName={item.name}
      />

      {/* Unban Modal */}
      <ConfirmationModal
        isOpen={showUnbanModal}
        onClose={() => setShowUnbanModal(false)}
        onConfirm={() => {
          unban(
            { data: { userId: item.id } },
            { onSuccess: () => setShowUnbanModal(false) },
          );
        }}
        title={m.users_unban_modal_title()}
        message={m.users_unban_modal_desc({ name: item.name })}
        confirmLabel={m.users_unban_modal_confirm()}
        isLoading={isUnbanning}
      />
    </div>
  );
};

// ============ Actions Dropdown ============

const RowActions = ({
  item,
  canManage,
  isOpen,
  setIsOpen,
  onRole,
  onBan,
  onUnban,
  isLoading,
}: {
  item: UserAdminItem;
  canManage: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  onRole: () => void;
  onBan: () => void;
  onUnban: () => void;
  isLoading: boolean;
}) => {
  if (!canManage) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="h-6 w-auto px-2 text-[10px] font-mono text-muted-foreground rounded-none pointer-events-none opacity-60"
      >
        <span>[ {m.users_protected()} ]</span>
      </Button>
    );
  }

  const isAdmin = item.role === "admin";
  const isBanned = item.banned;

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="sm"
        className="h-6 w-auto px-2 text-[10px] font-mono text-muted-foreground hover:text-foreground rounded-none gap-1"
        disabled={isLoading}
        onClick={() => setIsOpen(!isOpen)}
        title={m.users_action_btn()}
      >
        {isLoading ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          <span>[ {m.users_action_btn()} ]</span>
        )}
      </Button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-48 bg-background border border-border/30 z-50 p-1 animate-in fade-in zoom-in-95 duration-200">
          <div className="space-y-0.5">
            <button
              onClick={onRole}
              className="w-full flex items-center justify-between px-3 py-2 text-[10px] font-mono text-left hover:bg-muted/10 transition-colors text-foreground group"
            >
              <span>
                {isAdmin
                  ? m.users_action_set_user()
                  : m.users_action_set_admin()}
              </span>
              <ShieldCheck className="h-3 w-3 opacity-0 group-hover:opacity-100" />
            </button>
          </div>

          <div className="h-px bg-border/30 my-1" />

          {isBanned ? (
            <button
              onClick={onUnban}
              className="w-full flex items-center justify-between px-3 py-2 text-[10px] font-mono text-left hover:bg-muted/10 transition-colors text-foreground group"
            >
              <span>{m.users_action_unban()}</span>
              <ShieldCheck className="h-3 w-3 opacity-0 group-hover:opacity-100" />
            </button>
          ) : (
            <button
              onClick={onBan}
              className="w-full flex items-center justify-between px-3 py-2 text-[10px] font-mono text-left hover:bg-red-500/10 text-red-500 transition-colors group"
            >
              <span>{m.users_action_ban()}</span>
              <UserX className="h-3 w-3 opacity-0 group-hover:opacity-100" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// ============ Badges ============

const RoleBadge = ({
  isSuperAdmin,
  isAdmin,
}: {
  isSuperAdmin: boolean;
  isAdmin: boolean;
}) => {
  if (isSuperAdmin) {
    return (
      <div className="font-mono text-[9px] uppercase tracking-widest text-amber-500">
        [{m.users_role_super()}]
      </div>
    );
  }
  return (
    <div
      className={`font-mono text-[9px] uppercase tracking-widest ${
        isAdmin ? "text-foreground" : "text-muted-foreground"
      }`}
    >
      [{isAdmin ? m.users_role_admin() : m.users_role_user()}]
    </div>
  );
};

const StatusBadge = ({ isBanned }: { isBanned: boolean }) => {
  return (
    <div
      className={`font-mono text-[9px] uppercase tracking-widest ${
        isBanned ? "text-red-500" : "text-foreground"
      }`}
    >
      [{isBanned ? m.users_status_banned() : m.users_status_active()}]
    </div>
  );
};

// ============ Ban Modal ============

const BanModal = ({
  isOpen,
  onClose,
  onConfirm,
  isLoading,
  userName,
}: {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
  isLoading: boolean;
  userName: string;
}) => {
  const [reason, setReason] = useState("");

  if (isFlare) {
    return (
      <ConfirmationModal
        isOpen={isOpen}
        onClose={() => {
          setReason("");
          onClose();
        }}
        onConfirm={() => onConfirm(reason || undefined)}
        title={m.users_ban_modal_title()}
        message={m.users_ban_modal_desc({ name: userName })}
        confirmLabel={m.users_ban_modal_confirm()}
        isLoading={isLoading}
      >
        <label className="mt-4 block space-y-2">
          <span>{m.users_ban_modal_label()}</span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder={m.users_ban_modal_placeholder()}
            className="w-full min-w-0 resize-y rounded-xl border border-border bg-background p-3 text-base leading-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
          />
        </label>
      </ConfirmationModal>
    );
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="fixed inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative bg-background border border-border/30 p-8 max-w-md w-full mx-4 animate-in fade-in zoom-in-95 duration-200">
        <h3 className="text-lg font-serif font-medium mb-2">
          {m.users_ban_modal_title()}
        </h3>
        <p className="text-sm text-muted-foreground mb-6">
          {m.users_ban_modal_desc({ name: userName })}
        </p>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
              {m.users_ban_modal_label()}
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full bg-transparent border border-border/50 px-3 py-2 text-sm font-sans focus:border-foreground focus:outline-none transition-colors resize-none"
              rows={3}
              placeholder={m.users_ban_modal_placeholder()}
              maxLength={500}
            />
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <Button
              variant="ghost"
              onClick={onClose}
              className="font-mono text-[10px] uppercase tracking-widest rounded-none"
            >
              {m.common_cancel()}
            </Button>
            <Button
              onClick={() => onConfirm(reason || undefined)}
              disabled={isLoading}
              className="rounded-none bg-red-600 text-white hover:bg-red-700 font-mono text-[10px] uppercase tracking-widest"
            >
              {isLoading ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                m.users_ban_modal_confirm()
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============ Fuwari Table ============

function FuwariUserManagementTable({
  search,
  page = 1,
}: UserManagementTableProps) {
  const navigate = routeApi.useNavigate();
  const {
    data: response,
    isLoading,
    isError,
  } = useQuery(
    adminUsersQuery({
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      search,
    }),
  );

  if (isLoading) {
    return (
      <div className="fuwari-card-base p-6 sm:p-8 md:p-10 flex items-center justify-center">
        <Loader2 size={28} className="animate-spin fuwari-text-50" />
      </div>
    );
  }

  if (isError || !response) {
    return (
      <div className="fuwari-card-base p-6 sm:p-8 md:p-10 flex flex-col items-center justify-center text-center gap-3 fuwari-text-50">
        <ShieldAlert size={40} strokeWidth={1} className="opacity-30" />
        <p className="text-sm">{m.users_admin_load_fail()}</p>
      </div>
    );
  }

  if (response.items.length === 0) {
    return (
      <>
        <div className="py-24 text-center text-muted-foreground">
          <p>{m.users_empty()}</p>
        </div>
        <AdminPagination
          currentPage={page}
          totalPages={Math.ceil(response.total / PAGE_SIZE)}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={0}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </>
    );
  }

  const totalPages = Math.ceil(response.total / PAGE_SIZE);

  return (
    <div className="fuwari-card-base p-3 sm:p-4 md:p-6">
      {/* List Header (Desktop) */}
      <div className="hidden md:grid grid-cols-12 gap-4 px-2 pb-3 text-xs fuwari-text-50">
        <div className="col-span-3 font-bold">{m.users_th_user()}</div>
        <div className="col-span-2 font-bold">{m.users_th_role()}</div>
        <div className="col-span-2 font-bold">{m.users_th_status()}</div>
        <div className="col-span-1 font-bold">{m.users_th_comments()}</div>
        <div className="col-span-2 font-bold">{m.users_th_joined()}</div>
        <div className="col-span-2 text-right font-bold">
          {m.users_th_actions()}
        </div>
      </div>

      <div>
        {response.items.map((item) => (
          <FuwariUserRow
            key={item.id}
            item={item}
            actor={response.currentUser}
          />
        ))}
      </div>

      <div className="pt-4 sm:pt-6">
        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(newPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: newPage,
              })) as never,
            })
          }
        />
      </div>
    </div>
  );
}

function FuwariUserRow({
  item,
  actor,
}: {
  item: UserAdminItem;
  actor: { id: string; isSuperAdmin: boolean };
}) {
  const isSelf = item.id === actor.id;
  const actorIsSuper = actor.isSuperAdmin;

  const canManage =
    !item.isSuperAdmin && (actorIsSuper || item.role !== "admin");

  const [isOpen, setIsOpen] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [showBanModal, setShowBanModal] = useState(false);
  const [showUnbanModal, setShowUnbanModal] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { setRole, ban, unban, isSettingRole, isBanning, isUnbanning } =
    useAdminUsers();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const isLoading = isSettingRole || isBanning || isUnbanning;
  const isAdmin = item.role === "admin";
  const isBanned = item.banned;

  return (
    <div ref={menuRef}>
      {/* Desktop Row */}
      <div className="hidden md:grid grid-cols-12 gap-4 px-2 py-3.5 items-center border-t border-(--fuwari-input-border) hover:bg-(--fuwari-btn-regular-bg) transition-colors">
        <div className="col-span-3 flex items-center gap-3 overflow-hidden min-w-0">
          <div className="w-9 h-9 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
            {item.image ? (
              <AvatarImage
                src={item.image}
                name={item.name}
                className="w-full h-full object-cover rounded-xl"
              />
            ) : (
              <span className="text-sm font-bold text-(--fuwari-primary)">
                {item.name.slice(0, 1) || "?"}
              </span>
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-sm font-bold fuwari-text-90 truncate">
              {item.name}
              {isSelf && (
                <span className="ml-2 text-xs fuwari-text-30">
                  ({m.users_self()})
                </span>
              )}
            </div>
            <div className="text-xs fuwari-text-50 truncate">{item.email}</div>
          </div>
        </div>

        <div className="col-span-2">
          <FuwariRoleBadge isSuperAdmin={item.isSuperAdmin} isAdmin={isAdmin} />
        </div>

        <div className="col-span-2">
          <FuwariStatusBadge isBanned={isBanned} />
        </div>

        <div className="col-span-1 text-sm fuwari-text-75">
          {item.totalComments}
        </div>

        <div className="col-span-2 text-sm fuwari-text-50">
          {formatDate(item.createdAt).split(" ")[0]}
        </div>

        <div className="col-span-2 flex justify-end">
          <FuwariRowActions
            item={item}
            canManage={canManage}
            isOpen={isOpen}
            setIsOpen={setIsOpen}
            onRole={() => {
              setIsOpen(false);
              setShowRoleModal(true);
            }}
            onBan={() => {
              setIsOpen(false);
              setShowBanModal(true);
            }}
            onUnban={() => {
              setIsOpen(false);
              setShowUnbanModal(true);
            }}
            isLoading={isLoading}
          />
        </div>
      </div>

      {/* Mobile Row */}
      <div className="md:hidden p-3 space-y-3 border-t border-(--fuwari-input-border)">
        <div className="flex justify-between items-start">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
              {item.image ? (
                <AvatarImage
                  src={item.image}
                  name={item.name}
                  className="w-full h-full object-cover rounded-xl"
                />
              ) : (
                <span className="text-sm font-bold text-(--fuwari-primary)">
                  {item.name.slice(0, 1) || "?"}
                </span>
              )}
            </div>
            <div>
              <div className="text-sm font-bold fuwari-text-90">
                {item.name}
              </div>
              <div className="text-xs fuwari-text-50">{item.email}</div>
            </div>
          </div>
          <FuwariStatusBadge isBanned={isBanned} />
        </div>

        <div className="flex items-center gap-2 flex-wrap text-sm fuwari-text-50">
          <FuwariRoleBadge isSuperAdmin={item.isSuperAdmin} isAdmin={isAdmin} />
          <span>·</span>
          <span>{m.users_mobile_comments({ count: item.totalComments })}</span>
          <span>·</span>
          <span>{formatDate(item.createdAt).split(" ")[0]}</span>
        </div>

        <div className="flex justify-end pt-3 border-t border-(--fuwari-input-border)">
          <FuwariRowActions
            item={item}
            canManage={canManage}
            isOpen={isOpen}
            setIsOpen={setIsOpen}
            onRole={() => {
              setIsOpen(false);
              setShowRoleModal(true);
            }}
            onBan={() => {
              setIsOpen(false);
              setShowBanModal(true);
            }}
            onUnban={() => {
              setIsOpen(false);
              setShowUnbanModal(true);
            }}
            isLoading={isLoading}
          />
        </div>
      </div>

      {/* Role Modal */}
      <ConfirmationModal
        isOpen={showRoleModal}
        onClose={() => setShowRoleModal(false)}
        onConfirm={() => {
          setRole(
            {
              data: {
                userId: item.id,
                role: isAdmin ? "user" : "admin",
              },
            },
            { onSuccess: () => setShowRoleModal(false) },
          );
        }}
        title={isAdmin ? m.users_set_user_title() : m.users_set_admin_title()}
        message={
          isAdmin
            ? m.users_set_user_message({ name: item.name })
            : m.users_set_admin_message({ name: item.name })
        }
        confirmLabel={m.users_set_role_confirm()}
        isLoading={isSettingRole}
      />

      {/* Ban Modal */}
      <FuwariBanModal
        isOpen={showBanModal}
        onClose={() => setShowBanModal(false)}
        onConfirm={(reason) => {
          ban(
            { data: { userId: item.id, reason } },
            { onSuccess: () => setShowBanModal(false) },
          );
        }}
        isLoading={isBanning}
        userName={item.name}
      />

      {/* Unban Modal */}
      <ConfirmationModal
        isOpen={showUnbanModal}
        onClose={() => setShowUnbanModal(false)}
        onConfirm={() => {
          unban(
            { data: { userId: item.id } },
            { onSuccess: () => setShowUnbanModal(false) },
          );
        }}
        title={m.users_unban_modal_title()}
        message={m.users_unban_modal_desc({ name: item.name })}
        confirmLabel={m.users_unban_modal_confirm()}
        isLoading={isUnbanning}
      />
    </div>
  );
}

function FuwariRowActions({
  item,
  canManage,
  isOpen,
  setIsOpen,
  onRole,
  onBan,
  onUnban,
  isLoading,
}: {
  item: UserAdminItem;
  canManage: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  onRole: () => void;
  onBan: () => void;
  onUnban: () => void;
  isLoading: boolean;
}) {
  if (!canManage) {
    return (
      <span className="text-xs fuwari-text-30">[ {m.users_protected()} ]</span>
    );
  }

  const isAdmin = item.role === "admin";
  const isBanned = item.banned;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={isLoading}
        className="fuwari-btn-regular rounded-lg h-9 px-3 text-sm font-medium active:scale-90 hover:text-(--fuwari-primary) transition-colors disabled:opacity-60"
      >
        {isLoading ? (
          <Loader2 size={14} className="animate-spin" />
        ) : (
          <span>{m.users_action_btn()}</span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-52 fuwari-card-base border border-(--fuwari-input-border) shadow-xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-200">
          <button
            onClick={onRole}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm fuwari-text-75 hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary) transition-colors group"
          >
            <span>
              {isAdmin ? m.users_action_set_user() : m.users_action_set_admin()}
            </span>
            <ShieldCheck className="h-4 w-4 opacity-0 group-hover:opacity-100" />
          </button>

          <div className="h-px bg-(--fuwari-input-border) my-1" />

          {isBanned ? (
            <button
              onClick={onUnban}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm fuwari-text-75 hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary) transition-colors group"
            >
              <span>{m.users_action_unban()}</span>
              <ShieldCheck className="h-4 w-4 opacity-0 group-hover:opacity-100" />
            </button>
          ) : (
            <button
              onClick={onBan}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm text-red-500 hover:bg-red-500/10 transition-colors group"
            >
              <span>{m.users_action_ban()}</span>
              <UserX className="h-4 w-4 opacity-0 group-hover:opacity-100" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FuwariRoleBadge({
  isSuperAdmin,
  isAdmin,
}: {
  isSuperAdmin: boolean;
  isAdmin: boolean;
}) {
  if (isSuperAdmin) {
    return (
      <span className="bg-amber-500/15 text-amber-500 rounded-lg px-2.5 py-1 text-xs font-semibold">
        {m.users_role_super()}
      </span>
    );
  }
  if (isAdmin) {
    return (
      <span className="bg-(--fuwari-primary)/10 text-(--fuwari-primary) rounded-lg px-2.5 py-1 text-xs font-semibold">
        {m.users_role_admin()}
      </span>
    );
  }
  return (
    <span className="bg-(--fuwari-btn-regular-bg) rounded-lg px-2.5 py-1 text-xs font-medium fuwari-text-75">
      {m.users_role_user()}
    </span>
  );
}

function FuwariStatusBadge({ isBanned }: { isBanned: boolean }) {
  if (isBanned) {
    return (
      <span className="bg-red-500/10 text-red-500 rounded-lg px-2.5 py-1 text-xs font-semibold">
        {m.users_status_banned()}
      </span>
    );
  }
  return (
    <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-lg px-2.5 py-1 text-xs font-semibold">
      {m.users_status_active()}
    </span>
  );
}

// ============ Fuwari Ban Modal ============

function FuwariBanModal({
  isOpen,
  onClose,
  onConfirm,
  isLoading,
  userName,
}: {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
  isLoading: boolean;
  userName: string;
}) {
  const [reason, setReason] = useState("");

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative fuwari-card-base border border-(--fuwari-input-border) shadow-2xl p-6 sm:p-8 max-w-md w-full mx-4 animate-in fade-in zoom-in-95 duration-200">
        <h3 className="text-lg font-bold fuwari-text-90 mb-1.5">
          {m.users_ban_modal_title()}
        </h3>
        <p className="text-sm fuwari-text-50 mb-6">
          {m.users_ban_modal_desc({ name: userName })}
        </p>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-bold fuwari-text-75">
              {m.users_ban_modal_label()}
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) px-3 py-2 text-sm fuwari-text-90 focus-visible:border-(--fuwari-primary)/50 focus-visible:outline-none transition-colors resize-none"
              rows={3}
              placeholder={m.users_ban_modal_placeholder()}
              maxLength={500}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              onClick={onClose}
              className="h-10 px-4 rounded-xl text-sm font-medium fuwari-text-75"
            >
              {m.common_cancel()}
            </Button>
            <Button
              onClick={() => onConfirm(reason || undefined)}
              disabled={isLoading}
              className="h-10 px-5 rounded-xl gap-2 bg-red-600 text-white hover:bg-red-700 active:scale-95 disabled:opacity-60"
            >
              {isLoading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                m.users_ban_modal_confirm()
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
