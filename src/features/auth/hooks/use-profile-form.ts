import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AUTH_KEYS } from "@/features/auth/queries";
import { COMMENTS_KEYS } from "@/features/comments/queries";
import { FRIEND_LINKS_KEYS } from "@/features/friend-links/queries";
import { parseManagedMediaUrl } from "@/features/media/utils/post-media-access";
import { MOMENTS_KEYS } from "@/features/moments/queries";
import { authClient } from "@/lib/auth/auth.client";
import { getProfileAuthErrorMessage } from "@/lib/auth/auth-errors";
import type { Messages } from "@/lib/i18n";
import { m } from "@/paraglide/messages";

const createProfileSchema = (messages: Messages) =>
  z.object({
    name: z
      .string()
      .min(2, messages.profile_validation_name_min())
      .max(20, messages.profile_validation_name_max()),
    image: z
      .string()
      .trim()
      .refine((value) => {
        if (!value) return true;
        if (value.startsWith("/images/") || value.startsWith("/media/file/")) {
          return (
            !value.includes("\\") &&
            !/(?:^|[/])(?:[.]|%2e){1,2}(?:[/]|$)/i.test(value) &&
            !!parseManagedMediaUrl(value)
          );
        }
        return z.url({ protocol: /^https?$/ }).safeParse(value).success;
      }, messages.profile_validation_avatar_invalid())
      .optional(),
  });

type ProfileSchema = z.infer<ReturnType<typeof createProfileSchema>>;

export interface UseProfileFormOptions {
  user: { name: string; image?: string | null } | undefined;
}

export function useProfileForm(options: UseProfileFormOptions) {
  const { user } = options;
  const client = useQueryClient();

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ProfileSchema>({
    resolver: standardSchemaResolver(createProfileSchema(m)),
    values: {
      name: user?.name || "",
      image: user?.image || "",
    },
  });

  const onSubmit = async (data: ProfileSchema) => {
    const { error } = await authClient.updateUser({
      name: data.name,
      image: data.image,
    });
    if (error) {
      toast.error(m.profile_toast_update_failed(), {
        description:
          getProfileAuthErrorMessage(error, m) ?? m.auth_error_default_desc(),
      });
      return;
    }
    for (const queryKey of [
      AUTH_KEYS.session,
      COMMENTS_KEYS.all,
      MOMENTS_KEYS.publicPage,
      FRIEND_LINKS_KEYS.approved,
    ])
      void client.invalidateQueries({ queryKey });
    toast.success(m.profile_toast_profile_updated(), {
      description: m.profile_toast_name_changed({ name: data.name }),
    });
  };

  return {
    register,
    errors,
    handleSubmit: handleSubmit(onSubmit),
    isSubmitting,
    imagePreview: watch("image")?.trim() || "",
  };
}

export type UseProfileFormReturn = ReturnType<typeof useProfileForm>;
