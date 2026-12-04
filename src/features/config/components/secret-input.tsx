import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { type FieldPath, useFormContext, useWatch } from "react-hook-form";
import { Input } from "@/components/ui/input";
import type { SystemConfig } from "@/features/config/config.schema";
import {
  configSecretSlots,
  hasConfiguredSecret,
} from "@/features/config/config-secrets";
import { SECRET_CLEAR_SENTINEL } from "@/features/config/config-secrets.schema";
import { systemConfigQuery } from "@/features/config/queries";
import { m } from "@/paraglide/messages";

type SecretInputProps = Omit<
  ComponentProps<typeof Input>,
  "name" | "value" | "defaultValue"
> & { name: string; value?: string };
/** Blank keeps a stored value; clear is a separate, explicit form intent. */
export function SecretInput({
  name,
  value: controlled,
  onChange,
  placeholder,
  type = "password",
  ...props
}: SecretInputProps) {
  const { control, getValues, setValue } = useFormContext<SystemConfig>();
  const value = useWatch({ control, name: name as FieldPath<SystemConfig> });
  const { data } = useQuery(systemConfigQuery);
  const reference = configSecretSlots(getValues()).find(
    (slot) => slot.formPath === name,
  );
  const configured =
    reference && hasConfiguredSecret(data?.configuredSecrets, reference);
  const current = controlled ?? (typeof value === "string" ? value : "");
  const clearing = current === SECRET_CLEAR_SENTINEL;
  const set = (next: string) =>
    setValue(name as FieldPath<SystemConfig>, next, {
      shouldDirty: true,
      shouldTouch: true,
      shouldValidate: true,
    });
  return (
    <div className="space-y-2">
      <Input
        {...props}
        name={name}
        type={type}
        autoComplete="new-password"
        value={clearing ? "" : current}
        placeholder={
          clearing
            ? m.settings_secret_clear_pending()
            : configured
              ? m.settings_secret_configured_ph()
              : placeholder
        }
        onChange={(event) => {
          set(event.target.value);
          onChange?.(event);
        }}
      />
      <div className="flex flex-wrap gap-3 text-xs">
        {clearing ? (
          <span role="status">{m.settings_secret_clear_pending()}</span>
        ) : null}
        {(configured || current) && (
          <button
            type="button"
            className="underline text-muted-foreground"
            onClick={() => set(clearing ? "" : SECRET_CLEAR_SENTINEL)}
          >
            {clearing ? m.settings_secret_keep() : m.settings_secret_clear()}
          </button>
        )}
        {!clearing && current && configured && (
          <button
            type="button"
            className="underline text-muted-foreground"
            onClick={() => set("")}
          >
            {m.settings_secret_keep()}
          </button>
        )}
      </div>
    </div>
  );
}
