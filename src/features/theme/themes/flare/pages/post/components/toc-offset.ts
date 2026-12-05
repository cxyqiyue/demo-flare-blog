const HEADING_GAP = 12;

type NavbarBounds = Pick<DOMRect, "top" | "bottom" | "height">;

/** Leave room below the visible fixed navigation, including its top inset. */
export function getFlareHeadingOffset(
  navbarBounds: NavbarBounds | null,
  viewportHeight: number,
  navbarVisible = true,
): number {
  if (
    !navbarVisible ||
    !navbarBounds ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0 ||
    !Number.isFinite(navbarBounds.top) ||
    !Number.isFinite(navbarBounds.bottom) ||
    !Number.isFinite(navbarBounds.height) ||
    navbarBounds.height <= 0 ||
    navbarBounds.bottom <= 0 ||
    navbarBounds.top >= viewportHeight
  ) {
    return HEADING_GAP;
  }

  return Math.min(navbarBounds.bottom, viewportHeight) + HEADING_GAP;
}
