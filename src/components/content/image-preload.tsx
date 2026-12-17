import { useImageReferrerPolicy } from "@/lib/image-request-policy";

/** React hoists this hint into head using the same request policy as the image. */
export function ImagePreload({ src }: { src: string }) {
  const referrerPolicy = useImageReferrerPolicy(src);
  return (
    <link rel="preload" as="image" href={src} referrerPolicy={referrerPolicy} />
  );
}
