import { type ComponentProps, useId } from "react";
import { Input } from "@/components/ui/input";

export function FlareFriendLinkFormField({
  label,
  placeholder,
  error,
  inputProps,
}: {
  label: string;
  placeholder?: string;
  error?: string;
  inputProps: ComponentProps<typeof Input>;
}) {
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <Input
        {...inputProps}
        id={id}
        placeholder={placeholder}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        className="w-full min-w-0 text-base sm:text-sm"
      />
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="break-words text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
