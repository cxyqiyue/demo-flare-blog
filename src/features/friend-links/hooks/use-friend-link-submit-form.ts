import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { useForm } from "react-hook-form";
import { m } from "@/paraglide/messages";
import type { SubmitFriendLinkInput } from "../friend-links.schema";
import { createSubmitFriendLinkSchema } from "../friend-links.schema";
import { useFriendLinks } from "./use-friend-links";

export function useFriendLinkSubmitForm(
  defaultEmail?: string,
  viewer: string | null = null,
) {
  const { submit, isSubmitting } = useFriendLinks(viewer);
  const emptyValues: SubmitFriendLinkInput = {
    siteName: "",
    siteUrl: "",
    description: "",
    logoUrl: "",
    contactEmail: defaultEmail || "",
  };

  const form = useForm<SubmitFriendLinkInput>({
    resolver: standardSchemaResolver(createSubmitFriendLinkSchema(m)),
    defaultValues: emptyValues,
  });

  const handleSubmit = async (data: SubmitFriendLinkInput) => {
    try {
      const submitted = { ...data };
      const result = await submit({ data });
      if (result.error) return;
      const current = form.getValues();
      // A successful request must not clear edits made while it was pending.
      if (
        (
          [
            "siteName",
            "siteUrl",
            "description",
            "logoUrl",
            "contactEmail",
          ] as const
        ).every((key) => current[key] === submitted[key])
      ) {
        form.reset(emptyValues);
      }
    } catch {
      // Error toast is handled by mutation onSuccess branch / global onError
      // Keep form state intact on error
    }
  };

  return {
    register: form.register,
    errors: form.formState.errors,
    handleSubmit: form.handleSubmit(handleSubmit),
    isSubmitting,
  };
}

export type UseFriendLinkSubmitFormReturn = ReturnType<
  typeof useFriendLinkSubmitForm
>;
