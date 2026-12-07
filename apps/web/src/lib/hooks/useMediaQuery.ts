"use client";

import { useCallback, useSyncExternalStore } from "react";

/** SSR・初回の判定前はnull。画面幅が分かるまで不要な取得を始めない。 */
export function useMediaQuery(query: string): boolean | null {
  const subscribe = useCallback((notify: () => void) => {
    if (!window.matchMedia) return () => {};
    const media = window.matchMedia(query);
    media.addEventListener("change", notify);
    return () => media.removeEventListener("change", notify);
  }, [query]);
  const snapshot = useCallback(() => window.matchMedia?.(query).matches ?? false, [query]);
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
