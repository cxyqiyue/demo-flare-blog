import { ImageOff, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface MediaImageProps {
  src: string;
  alt: string;
  className?: string;
  retry?: boolean;
}

/** Thumbnail consumers sit inside a button, so retry is opt-in for details only. */
export function MediaImage(props: MediaImageProps) {
  return <MediaImageContent key={props.src} {...props} />;
}

function MediaImageContent({ src, alt, className, retry }: MediaImageProps) {
  const referrerPolicy = useImageReferrerPolicy(src);
  const imageRef = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth === 0) setFailed(true);
  }, [attempt]);

  if (failed) {
    return (
      <span className="flex max-w-full flex-col items-center justify-center gap-3 p-3 text-center text-sm text-muted-foreground">
        <span role="img" aria-label={m.flare_image_load_failed()}>
          <ImageOff size={28} aria-hidden="true" />
        </span>
        {retry ? (
          <>
            <span role="status">{m.flare_image_load_failed()}</span>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              <RotateCcw size={16} aria-hidden="true" />
              {m.error_retry()}
            </Button>
          </>
        ) : null}
      </span>
    );
  }

  return (
    <img
      key={attempt}
      ref={imageRef}
      referrerPolicy={referrerPolicy}
      src={src}
      alt={alt}
      loading={retry ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
      className={cn("max-w-full", className)}
    />
  );
}
