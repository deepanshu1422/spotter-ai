import { useSyncExternalStore } from "react";

/** Live result of a CSS media query (re-renders when it flips, e.g. on rotate or resize). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", notify);
      return () => mql.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Matches Tailwind's `lg` breakpoint, where the map sits beside the sidebar. */
export const DESKTOP_QUERY = "(min-width: 1024px)";
