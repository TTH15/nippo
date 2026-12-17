/** コース設定の色を薄い背景に使い、明暗にかかわらず名称を読めるようにする。 */
export function CourseChip({ name, color, truncate = false, size = "sm" }: { name: string; color?: string | null; truncate?: boolean; size?: "sm" | "md" }) {
  const hex = color?.match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i)?.[1];
  const resolved = hex ? `#${hex.length === 3 ? [...hex].map(c => c + c).join("") : hex}` : null;
  return <span className={`inline-flex min-w-0 max-w-full items-center rounded-md border py-1 font-semibold leading-snug break-words text-slate-800 ${size === "md" ? "px-2.5 text-sm" : "px-2 text-xs"}`}
    style={{ backgroundColor: resolved ? `${resolved}26` : "#f1f5f9", borderColor: resolved ? `${resolved}66` : "#e2e8f0" }}>{truncate ? <span className="truncate">{name}</span> : name}</span>;
}
