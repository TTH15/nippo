/** 本文の表示後に先読みする。節約・低速回線では本表示の通信を優先する。 */
export function scheduleIdlePrefetch(task: () => void): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || ["slow-2g", "2g"].includes(connection?.effectiveType ?? "")) return () => {};
  let cancelled = false;
  let idle: number | undefined;
  const timer = window.setTimeout(() => {
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(() => { if (!cancelled) task(); });
    else if (!cancelled) task();
  }, 600);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
