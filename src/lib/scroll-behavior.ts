/** Browser scroll behavior that respects the user's motion preference. */
export function preferredScrollBehavior(): "auto" | "smooth" {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
