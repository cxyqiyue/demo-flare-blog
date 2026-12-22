import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ImagePreload } from "@/components/content/image-preload";
import type { DefaultThemeBackground } from "@/features/config/site-config.schema";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";

const baseStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  pointerEvents: "none",
  zIndex: 0,
};

export function BackgroundLayer({
  background,
}: {
  background?: DefaultThemeBackground;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const homeReferrerPolicy = useImageReferrerPolicy(
    background?.homeImage ?? "",
  );
  const globalReferrerPolicy = useImageReferrerPolicy(
    background?.globalImage ?? "",
  );
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const isHomepage = pathname === "/" || pathname === "";
  const hasAnyImage = Boolean(
    background &&
      (background.homeImage !== "" || background.globalImage !== ""),
  );

  // Directly set --scroll-progress CSS variable — no React re-renders on scroll
  useEffect(() => {
    if (!background || !hasAnyImage || !isHomepage) return;

    const handleScroll = () => {
      const progress = Math.min(window.scrollY / window.innerHeight, 1);
      containerRef.current?.style.setProperty(
        "--scroll-progress",
        String(progress),
      );
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [background, hasAnyImage, isHomepage]);

  if (!background || !hasAnyImage) return null;

  const {
    homeImage,
    globalImage,
    light,
    dark,
    backdropBlur,
    transitionDuration,
  } = background;
  const imageStyle: React.CSSProperties = {
    ...baseStyle,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    objectPosition: "center",
    filter: backdropBlur ? `blur(${backdropBlur}px)` : undefined,
  };

  const transition = `opacity ${transitionDuration}ms ease`;

  // CSS calc() derives opacity from --scroll-progress — no JS recomputation needed
  const homeOpacityExpr = isHomepage
    ? "calc((1 - var(--scroll-progress, 0)) * var(--bg-opacity))"
    : "0";
  const globalOpacityExpr = isHomepage
    ? "calc(var(--scroll-progress, 0) * var(--bg-opacity))"
    : "var(--bg-opacity)";

  return (
    <>
      {/* Preload background images — React 19 hoists <link> to <head> */}
      {homeImage && <ImagePreload src={homeImage} />}
      {globalImage && <ImagePreload src={globalImage} />}

      <div
        ref={containerRef}
        aria-hidden="true"
        className="[--bg-opacity:var(--bg-opacity-light)] dark:[--bg-opacity:var(--bg-opacity-dark)]"
        style={
          {
            "--bg-opacity-light": light.opacity,
            "--bg-opacity-dark": dark.opacity,
            "--scroll-progress": "0",
          } as React.CSSProperties
        }
      >
        {/* Home background image */}
        {homeImage && (
          <img
            src={homeImage}
            alt=""
            referrerPolicy={homeReferrerPolicy}
            style={{
              ...imageStyle,
              opacity: homeOpacityExpr,
              transition,
            }}
          />
        )}

        {/* Global background image */}
        {globalImage && (
          <img
            src={globalImage}
            alt=""
            referrerPolicy={globalReferrerPolicy}
            style={{
              ...imageStyle,
              opacity: globalOpacityExpr,
              transition,
            }}
          />
        )}

        {/* Overlay for text legibility */}
        {(isHomepage || Boolean(globalImage)) && (
          <div
            className="bg-[linear-gradient(to_bottom,transparent,rgba(255,255,255,0.3),rgba(255,255,255,0.8))] dark:bg-[linear-gradient(to_bottom,transparent,rgba(0,0,0,0.3),rgba(0,0,0,0.8))]"
            style={baseStyle}
          />
        )}
      </div>
    </>
  );
}
