import { AvatarImage } from "@/components/ui/avatar-image";
import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OAuthClientsSection } from "@/features/oauth-clients/components/oauth-clients-section";
import type { ProfilePageProps } from "@/features/theme/contract/pages";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { PageHeading } from "../../../components/page-heading";

export function ProfilePage({
  user,
  profileForm,
  passwordForm,
  notification,
  subscription,
  logout,
}: ProfilePageProps) {
  const imagePreview = profileForm.imagePreview ?? user.image;
  const inputClassName =
    "h-11 rounded-lg border border-border/60 bg-background/60 px-3 text-base md:text-sm shadow-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:border-border";
  const sectionClassName = "flare-surface p-5 md:p-7 space-y-5";

  return (
    <div className="flare-profile flare-enter flex w-full flex-col space-y-4 font-sans text-sm leading-relaxed md:space-y-6">
      <section className={sectionClassName}>
        <PageHeading
          title={m.profile_settings()}
          description={m.profile_settings_desc()}
        />

        <div className="flex items-center gap-4 sm:gap-5 pt-1">
          <div
            className="w-20 h-20 rounded-full overflow-hidden border border-border/60 bg-muted/30 relative shrink-0"
            style={{ viewTransitionName: "user-avatar" }}
          >
            {imagePreview ? (
              <AvatarImage
                src={imagePreview}
                alt={user.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
                {user.name.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg md:text-xl font-semibold text-foreground truncate">
              {user.name}
            </h2>
            <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
              <span>
                {user.role === "admin"
                  ? m.profile_role_admin()
                  : m.profile_role_reader()}
              </span>
              <span className="break-all">{user.email}</span>
            </div>
          </div>
        </div>
      </section>

      <section className={sectionClassName}>
        <h2 className="text-lg font-semibold text-foreground">
          {m.profile_basic_info()}
        </h2>
        <form onSubmit={profileForm.handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <label
              htmlFor="profile-name"
              className="text-sm font-medium text-foreground/90"
            >
              {m.profile_name()}
            </label>
            <Input
              id="profile-name"
              {...profileForm.register("name")}
              aria-invalid={Boolean(profileForm.errors.name)}
              aria-describedby={
                profileForm.errors.name ? "profile-name-error" : undefined
              }
              className={inputClassName}
            />
            {profileForm.errors.name && (
              <span
                id={"profile-name-error"}
                role="alert"
                className="text-sm text-destructive"
              >
                {profileForm.errors.name.message}
              </span>
            )}
          </div>

          <div className="space-y-2">
            <label
              htmlFor="profile-image"
              className="text-sm font-medium text-foreground/90"
            >
              {m.profile_avatar_url()}
            </label>
            <Input
              id="profile-image"
              {...profileForm.register("image")}
              aria-invalid={Boolean(profileForm.errors.image)}
              aria-describedby={
                profileForm.errors.image ? "profile-image-error" : undefined
              }
              className={inputClassName}
              placeholder={m.profile_avatar_url_placeholder()}
            />
            {profileForm.errors.image && (
              <span
                id={"profile-image-error"}
                role="alert"
                className="text-sm text-destructive"
              >
                {profileForm.errors.image.message}
              </span>
            )}
          </div>

          <div className="pt-1">
            <Button
              type="submit"
              disabled={profileForm.isSubmitting}
              className="rounded-full"
            >
              {profileForm.isSubmitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin" />
                  {m.profile_saving()}
                </span>
              ) : (
                m.profile_save_changes()
              )}
            </Button>
          </div>
        </form>
      </section>

      {notification.available && (
        <section className={sectionClassName}>
          <h2 className="text-lg font-semibold text-foreground">
            {m.profile_preferences()}
          </h2>
          <div className="flex flex-col items-start gap-4 rounded-xl border border-border/50 bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 min-w-0">
              <span className="text-sm font-medium text-foreground block">
                {m.profile_email_notify()}
              </span>
              <span className="text-sm text-muted-foreground block">
                {m.profile_email_notify_desc()}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={notification.isLoading || notification.isPending}
              onClick={notification.toggle}
              aria-pressed={notification.enabled}
              className={cn(
                "rounded-full shrink-0",
                notification.enabled && "border-foreground/30",
              )}
            >
              {notification.enabled
                ? m.profile_notify_enabled()
                : m.profile_notify_disabled()}
            </Button>
          </div>
        </section>
      )}

      <section className={sectionClassName}>
        <h2 className="text-lg font-semibold text-foreground">
          {m.profile_subscription_title()}
        </h2>
        <div className="flex flex-col items-start gap-4 rounded-xl border border-border/50 bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 min-w-0">
            <span className="text-sm font-medium text-foreground block">
              {m.profile_subscription_label()}
            </span>
            <span className="text-sm text-muted-foreground block">
              {subscription.available
                ? m.profile_subscription_desc()
                : m.profile_subscription_no_email()}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={subscription.isLoading || subscription.isPending}
            onClick={subscription.toggle}
            aria-pressed={subscription.subscribed}
            className={cn(
              "rounded-full shrink-0",
              subscription.subscribed && "border-foreground/30",
            )}
          >
            {subscription.isLoading
              ? m.profile_notify_status_loading()
              : subscription.subscribed
                ? m.profile_subscription_subscribed()
                : m.profile_subscription_not_subscribed()}
          </Button>
        </div>
      </section>

      {passwordForm && (
        <section className={sectionClassName}>
          <h2 className="text-lg font-semibold text-foreground">
            {m.profile_security_settings()}
          </h2>
          <form onSubmit={passwordForm.handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <label
                htmlFor="profile-current-password"
                className="text-sm font-medium text-foreground/90"
              >
                {m.profile_current_password()}
              </label>
              <Input
                id="profile-current-password"
                type="password"
                {...passwordForm.register("currentPassword")}
                aria-invalid={Boolean(passwordForm.errors.currentPassword)}
                aria-describedby={
                  passwordForm.errors.currentPassword
                    ? "profile-current-password-error"
                    : undefined
                }
                className={inputClassName}
              />
              {passwordForm.errors.currentPassword && (
                <span
                  id={"profile-current-password-error"}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {passwordForm.errors.currentPassword.message}
                </span>
              )}
            </div>

            <div className="space-y-2">
              <label
                htmlFor="profile-new-password"
                className="text-sm font-medium text-foreground/90"
              >
                {m.profile_new_password()}
              </label>
              <Input
                id="profile-new-password"
                type="password"
                {...passwordForm.register("newPassword")}
                aria-invalid={Boolean(passwordForm.errors.newPassword)}
                aria-describedby={
                  passwordForm.errors.newPassword
                    ? "profile-new-password-error"
                    : undefined
                }
                className={inputClassName}
              />
              {passwordForm.errors.newPassword && (
                <span
                  id={"profile-new-password-error"}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {passwordForm.errors.newPassword.message}
                </span>
              )}
            </div>

            <div className="space-y-2">
              <label
                htmlFor="profile-confirm-password"
                className="text-sm font-medium text-foreground/90"
              >
                {m.profile_confirm_password()}
              </label>
              <Input
                id="profile-confirm-password"
                type="password"
                {...passwordForm.register("confirmPassword")}
                aria-invalid={Boolean(passwordForm.errors.confirmPassword)}
                aria-describedby={
                  passwordForm.errors.confirmPassword
                    ? "profile-confirm-password-error"
                    : undefined
                }
                className={inputClassName}
              />
              {passwordForm.errors.confirmPassword && (
                <span
                  id={"profile-confirm-password-error"}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {passwordForm.errors.confirmPassword.message}
                </span>
              )}
            </div>

            <div className="pt-1">
              <Button
                type="submit"
                disabled={passwordForm.isSubmitting}
                variant="outline"
                className="rounded-full"
              >
                {passwordForm.isSubmitting ? (
                  <span className="flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin" />
                    {m.profile_updating()}
                  </span>
                ) : (
                  m.profile_update_password()
                )}
              </Button>
            </div>
          </form>
        </section>
      )}

      <section
        className={cn(
          sectionClassName,
          "flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3",
        )}
      >
        <div className="flex items-center gap-2">
          {user.role === "admin" && (
            <Link
              to="/admin"
              className="inline-flex items-center rounded-full border border-border/60 bg-background/60 px-4 py-2 text-sm text-foreground/80 hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              {m.profile_admin_dashboard()}
            </Link>
          )}
        </div>
        <Button
          variant="ghost"
          onClick={logout}
          className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-full"
        >
          {m.profile_logout()}
        </Button>
      </section>
      <OAuthClientsSection showEndpoint={false} />
    </div>
  );
}
