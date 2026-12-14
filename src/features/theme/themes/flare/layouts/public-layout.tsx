import { useLocation, useRouteContext } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { PublicLayoutProps } from "@/features/theme/contract/layouts";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { BackToTop } from "../components/back-to-top";
import { FirstScreen } from "./first-screen";
import { Footer } from "./footer";
import { IndexWidgets, LatestMoments } from "./index-widgets";
import { Navbar } from "./navbar";

const BANNER_HEIGHT_HOME = 78;
const BANNER_HEIGHT_PAGE = 30;
const BANNER_HEIGHT_FOCUSED = 18;

function isFocusedPath(pathname: string) {
  return (
    pathname.startsWith("/search") ||
    pathname.startsWith("/friend-links/submit") ||
    pathname.startsWith("/submit-friend-link") ||
    pathname.startsWith("/profile") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-link") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/verify-email") ||
    pathname.startsWith("/unsubscribe")
  );
}

export function PublicLayout({
  children,
  navOptions,
  user,
  isSessionLoading,
  logout,
}: PublicLayoutProps) {
  const { siteConfig } = useRouteContext({ from: "__root__" });
  const pathname = useLocation({ select: (l) => l.pathname });
  const isHome = pathname === "/";
  const focused = isFocusedPath(pathname);
  const bannerHeightVh = isHome
    ? BANNER_HEIGHT_HOME
    : focused
      ? BANNER_HEIGHT_FOCUSED
      : BANNER_HEIGHT_PAGE;
  const bannerImage = (
    siteConfig.theme?.flare?.homeBg ||
    siteConfig.theme?.fuwari?.homeBg ||
    ""
  ).trim();
  const bannerReferrerPolicy = useImageReferrerPolicy(bannerImage);
  const ambientImageRef = useRef<HTMLImageElement>(null);
  const bannerImageRef = useRef<HTMLImageElement>(null);
  const [imageState, setImageState] = useState({
    source: bannerImage,
    failed: false,
  });
  const bannerFailed = imageState.source === bannerImage && imageState.failed;
  const markBannerFailed = () =>
    setImageState({ source: bannerImage, failed: true });

  useEffect(() => {
    if (imageState.source !== bannerImage) {
      setImageState({ source: bannerImage, failed: false });
      return;
    }
    if (!bannerImage) return;
    const images = [ambientImageRef.current, bannerImageRef.current];
    if (images.some((image) => image?.complete && image.naturalWidth === 0)) {
      setImageState({ source: bannerImage, failed: true });
    }
  }, [bannerImage, imageState.source]);
  const showWidgets = !focused && !pathname.startsWith("/navigation");
  const isReadingPage = pathname.startsWith("/post/") || pathname === "/about";
  const pageInsetClass =
    "mx-auto w-full max-w-[var(--flare-page-width)] px-4 md:px-6";

  return (
    <div
      className="flare-shell"
      data-flare-home={isHome ? "true" : "false"}
      data-flare-focused={focused ? "true" : "false"}
    >
      {bannerImage && !bannerFailed ? (
        <div className="flare-ambient" aria-hidden="true">
          <img
            key={`ambient-${bannerImage}`}
            ref={ambientImageRef}
            src={bannerImage}
            alt=""
            decoding="async"
            referrerPolicy={bannerReferrerPolicy}
            onError={markBannerFailed}
          />
        </div>
      ) : null}
      <a
        href="#flare-main"
        className="flare-skip-link"
        onClick={() =>
          document.getElementById("flare-main")?.focus({ preventScroll: true })
        }
      >
        {m.flare_skip_to_content()}
      </a>
      <div className="fixed inset-x-0 top-0 z-50 pointer-events-none">
        <div
          data-flare-navbar
          className={cn("pointer-events-auto", pageInsetClass, "pt-2 md:pt-3")}
        >
          <Navbar
            navOptions={navOptions}
            user={user}
            isLoading={isSessionLoading}
            logout={logout}
            bannerHeightVh={bannerHeightVh}
          />
        </div>
      </div>
      <div className="flare-intro">
        <div className="flare-banner" aria-hidden="true">
          {bannerImage && !bannerFailed ? (
            <img
              key={`banner-${bannerImage}`}
              ref={bannerImageRef}
              src={bannerImage}
              alt=""
              className="flare-banner-image"
              fetchPriority={isHome ? "high" : "auto"}
              referrerPolicy={bannerReferrerPolicy}
              onError={markBannerFailed}
            />
          ) : (
            <div className="flare-banner-fallback" />
          )}
          <div className="flare-banner-overlay" />
        </div>
        {isHome ? <FirstScreen siteConfig={siteConfig} /> : null}
      </div>
      <div
        id="flare-content"
        className={cn("flare-body", pageInsetClass, "pb-10 md:pb-14")}
      >
        <div
          className="flare-layout"
          data-sidebar={false}
          data-reading={isReadingPage}
          data-moments={pathname === "/moments"}
        >
          <main
            id="flare-main"
            tabIndex={-1}
            className="flare-main"
            data-shell-region="main"
          >
            {children}
          </main>
          {isHome ? (
            <div className="flare-home-before">
              <IndexWidgets />
            </div>
          ) : null}
          {isHome ? (
            <div className="flare-home-after">
              <LatestMoments />
            </div>
          ) : showWidgets ? (
            <div className="flare-inner-after">
              <IndexWidgets />
            </div>
          ) : null}
        </div>
        <BackToTop />
        <div className="relative z-45 mt-8 md:mt-10" data-shell-region="footer">
          <Footer navOptions={navOptions} />
        </div>
      </div>
    </div>
  );
}
