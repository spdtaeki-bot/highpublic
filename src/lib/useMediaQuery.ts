import { useSyncExternalStore } from "react";

/** Tailwind 의 sm 미만과 같은 범위 */
export const PHONE_WIDTH = "(max-width: 639.98px)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
