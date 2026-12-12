import { ArrowUpRight, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolveMomentVideo } from "@/features/moments/video";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
import { m } from "@/paraglide/messages";

export function MomentVideo({ url }: { url: string }) {
  return <MomentVideoContent key={url} url={url} />;
}

function MomentVideoContent({ url }: { url: string }) {
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [posterAttempt, setPosterAttempt] = useState(0);
  const posterRef = useRef<HTMLImageElement>(null);
  const video = resolveMomentVideo(url);
  const poster = video?.kind === "hosted" ? video.poster : "";
  const posterReferrerPolicy = useImageReferrerPolicy(poster);
  useEffect(() => {
    const image = posterRef.current;
    // An SSR image can fail before React attaches its error listener.
    if (poster && image?.complete && image.naturalWidth === 0) {
      image.dispatchEvent(new Event("error"));
    }
  }, [poster, posterAttempt]);
  if (!video) return null;
  // Relative managed URLs have no hostname; show their path without a fake base.
  const sourceLabel = video.pageUrl.startsWith("/")
    ? video.pageUrl.split(/[?#]/, 1)[0]
    : new URL(video.pageUrl).hostname;

  return (
    <div className="overflow-hidden rounded-xl border border-border/50 bg-card">
      <div
        className="relative aspect-video overflow-hidden bg-muted"
        role="region"
        aria-label={m.moments_video_aria_label()}
      >
        {/* Native video posters cannot set referrerPolicy. Use the policy-aware
            preview only; native controls stay visible throughout playback. */}
        {!playing && !failed && poster && !posterFailed ? (
          <img
            key={posterAttempt}
            ref={posterRef}
            src={poster}
            alt=""
            loading="lazy"
            referrerPolicy={posterReferrerPolicy}
            onError={() => setPosterFailed(true)}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        ) : null}
        {failed ? (
          <div
            role="status"
            className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-sm"
          >
            <p>{m.moments_video_unavailable()}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setPosterFailed(false);
                  setFailed(false);
                }}
                className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 font-medium hover:bg-muted"
              >
                <RotateCcw size={15} aria-hidden="true" />
                {m.error_retry()}
              </button>
              <a
                href={video.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline"
              >
                {m.moments_video_open_original()}
              </a>
            </div>
          </div>
        ) : playing && video.kind !== "embed" ? (
          <video
            src={video.src}
            controls
            playsInline
            autoPlay
            preload="metadata"
            onError={() => setFailed(true)}
            className="relative h-full w-full object-contain"
            aria-label={m.moments_video_aria_label()}
          >
            <track kind="captions" />
          </video>
        ) : playing ? (
          <iframe
            src={video.src}
            title={m.moments_video_aria_label()}
            className="h-full w-full border-0"
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            className="group relative z-20 flex h-full w-full items-center justify-center text-sm text-foreground"
            aria-label={m.moments_video_play()}
          >
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/70 text-white shadow-lg transition-transform group-hover:scale-105">
              <Play size={24} fill="currentColor" />
            </span>
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
        <span className="truncate text-muted-foreground">{sourceLabel}</span>
        {posterFailed && !failed && !playing ? (
          <button
            type="button"
            onClick={() => {
              setPosterAttempt((attempt) => attempt + 1);
              setPosterFailed(false);
            }}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border border-border px-2 font-medium hover:bg-muted"
          >
            <RotateCcw size={13} aria-hidden="true" />
            {m.error_retry()}
          </button>
        ) : null}
        <a
          href={video.pageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:text-primary"
        >
          {m.moments_video_open_page()}
          <ArrowUpRight size={13} />
        </a>
      </div>
    </div>
  );
}
