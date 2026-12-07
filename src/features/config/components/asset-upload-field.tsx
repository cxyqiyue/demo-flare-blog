import { useMutation } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadSiteAssetFn } from "@/features/config/api/config.api";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface AssetUploadFieldProps {
  name: string;
  assetPath: string;
  /** Stable logical field identity for indexed fields, e.g. a useFieldArray row id. */
  identity?: string;
  accept: string;
  label: string;
  hint?: string;
  placeholder?: string;
  readOnly?: boolean;
  error?: string;
}

interface UploadBinding {
  name: string;
  assetPath: string;
  identity: string;
  revision: number;
  active: boolean;
}

interface UploadRequest {
  file: File;
  binding: UploadBinding;
  revision: number;
  value: unknown;
  sequence: number;
}

function getPreviewUrl(value: string): string | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.startsWith("/")) return trimmed;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return null;
}

export function AssetUploadField({
  name,
  assetPath,
  identity = name,
  accept,
  label,
  hint,
  placeholder,
  readOnly,
  error,
}: AssetUploadFieldProps) {
  const { register, setValue, getValues, subscribe, watch } = useFormContext();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bindingRef = useRef<UploadBinding | null>(null);
  const sequenceRef = useRef(0);
  const targetRef = useRef({ name, assetPath, identity });
  targetRef.current = { name, assetPath, identity };
  const id = useId();

  const value = watch(name);
  const previewUrl = getPreviewUrl(value);

  useEffect(() => {
    const binding: UploadBinding = {
      name,
      assetPath,
      identity,
      revision: 0,
      active: true,
    };
    bindingRef.current = binding;
    // Observe RHF writes synchronously, including edits reverted to the launch
    // value and array changes before React has committed the new row positions.
    const unsubscribe = subscribe({
      formState: { values: true },
      callback: ({ name: changedName }) => {
        if (
          !changedName ||
          changedName === name ||
          name.startsWith(`${changedName}.`)
        ) {
          binding.revision += 1;
        }
      },
    });
    return () => {
      binding.active = false;
      unsubscribe();
    };
  }, [name, assetPath, identity, subscribe]);

  const isCurrentUpload = (request: UploadRequest) => {
    const target = targetRef.current;
    const binding = request.binding;
    return (
      binding.active &&
      binding === bindingRef.current &&
      binding.name === target.name &&
      binding.identity === target.identity &&
      binding.assetPath === target.assetPath &&
      request.sequence === sequenceRef.current &&
      request.revision === binding.revision &&
      Object.is(getValues(binding.name), request.value)
    );
  };

  const uploadMutation = useMutation({
    mutationFn: async ({ file, binding }: UploadRequest) => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("assetPath", binding.assetPath);
      return uploadSiteAssetFn({ data: formData });
    },
    onSuccess: (result, request) => {
      if (!isCurrentUpload(request)) return;
      setValue(request.binding.name, result.url, { shouldDirty: true });
      toast.success(m.settings_asset_upload_success());
    },
    onError: (err, request) => {
      if (!isCurrentUpload(request)) return;
      toast.error(m.settings_asset_upload_fail(), {
        description: err instanceof Error ? err.message : undefined,
      });
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const binding = bindingRef.current;
    if (file && binding?.active) {
      uploadMutation.mutate({
        file,
        binding,
        revision: binding.revision,
        value: getValues(binding.name),
        sequence: ++sequenceRef.current,
      });
    }
    e.target.value = "";
  };

  const isUploading = uploadMutation.isPending;

  if (isFlare)
    return (
      <div className="min-w-0 space-y-2">
        <label htmlFor={id} className="block text-sm font-medium">
          {label}
        </label>
        {hint ? (
          <p
            id={`${id}-hint`}
            className="text-sm leading-6 text-muted-foreground"
          >
            {hint}
          </p>
        ) : null}
        <div className="flex flex-wrap items-start gap-2">
          <Input
            {...register(name)}
            id={id}
            readOnly={readOnly}
            aria-invalid={!!error}
            aria-describedby={hint ? `${id}-hint` : undefined}
            placeholder={placeholder ?? `/images/asset/${assetPath}`}
            className={cn(
              "min-w-0 flex-1 basis-48",
              error && "border-destructive",
            )}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={accept}
            onChange={handleFileChange}
            className="hidden"
            disabled={isUploading}
          />
          <Button
            type="button"
            variant="outline"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {isUploading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Upload size={16} />
            )}
            {isUploading
              ? m.settings_asset_uploading()
              : m.settings_asset_upload_btn()}
          </Button>
        </div>
        {previewUrl ? (
          <div className="h-14 w-14 overflow-hidden rounded-xl border border-border bg-muted/30">
            <img
              key={previewUrl}
              src={previewUrl}
              alt={label}
              className="h-full w-full object-contain"
              onError={(event) => {
                event.currentTarget.style.visibility = "hidden";
              }}
            />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );

  if (isFuwari) {
    return (
      <label className="block space-y-2">
        <div className="space-y-0.5">
          <p className="text-sm font-bold fuwari-text-75">{label}</p>
          {hint ? (
            <p className="text-xs sm:text-sm fuwari-text-50">{hint}</p>
          ) : null}
        </div>

        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex gap-2">
              <Input
                {...register(name)}
                readOnly={readOnly}
                className={cn(
                  error &&
                    "border-destructive focus-visible:border-destructive",
                  readOnly && "opacity-60",
                )}
                placeholder={placeholder ?? `/images/asset/${assetPath}`}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept={accept}
                onChange={handleFileChange}
                className="hidden"
                disabled={isUploading}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="shrink-0 flex items-center gap-2 rounded-xl fuwari-btn-regular h-9 px-3 text-xs font-medium fuwari-text-75 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isUploading ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Upload size={14} />
                )}
                <span>
                  {isUploading
                    ? m.settings_asset_uploading()
                    : m.settings_asset_upload_btn()}
                </span>
              </button>
            </div>
            {previewUrl ? (
              <div className="w-12 h-12 rounded-xl overflow-hidden border border-(--fuwari-input-border) bg-(--fuwari-input-bg)">
                <img
                  key={previewUrl}
                  src={previewUrl}
                  alt=""
                  className="w-full h-full object-contain"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />
              </div>
            ) : null}
          </div>
        </div>

        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </label>
    );
  }

  return (
    <label className="space-y-3">
      <div className="space-y-1 min-h-10 flex flex-col justify-end">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {hint ? (
          <p className="text-xs text-muted-foreground">{hint}</p>
        ) : (
          <div className="h-4" /> // Spacer for alignment
        )}
      </div>

      <div className="flex gap-3 items-start">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex gap-2">
            <Input
              {...register(name)}
              readOnly={readOnly}
              className={cn(
                error && "border-destructive focus-visible:border-destructive",
                readOnly && "border-dashed opacity-60 bg-muted/5",
              )}
              placeholder={placeholder ?? `/images/asset/${assetPath}`}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={accept}
              onChange={handleFileChange}
              className="hidden"
              disabled={isUploading}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="shrink-0 flex items-center gap-2 px-3 py-1.5 text-xs font-mono uppercase tracking-widest border border-border/50 bg-background hover:bg-accent/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUploading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Upload size={14} />
              )}
              <span>
                {isUploading
                  ? m.settings_asset_uploading()
                  : m.settings_asset_upload_btn()}
              </span>
            </button>
          </div>
          {previewUrl ? (
            <div className="w-12 h-12 rounded overflow-hidden border border-border/30 bg-muted/30">
              <img
                key={previewUrl}
                src={previewUrl}
                alt=""
                className="w-full h-full object-contain"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            </div>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </label>
  );
}
