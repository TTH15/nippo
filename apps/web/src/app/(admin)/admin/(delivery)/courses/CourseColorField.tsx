"use client";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPalette } from "@fortawesome/free-solid-svg-icons";

/** 開閉せずにその場で選ぶコースの色。最後の丸から一覧に無い色も選べる。 */
export function CourseColorField({ colors, value, onChange }: {
  colors: readonly string[];
  value: string;
  onChange: (color: string) => void;
}) {
  const custom = !colors.some((color) => color.toLowerCase() === value.toLowerCase());
  const ring = (selected: boolean) => selected ? "ring-2 ring-slate-900 ring-offset-2" : "";
  return (
    <div role="group" aria-label="コース色" className="flex flex-wrap gap-2.5 p-1">
      {colors.map((color) => {
        const selected = color.toLowerCase() === value.toLowerCase();
        return (
          <button key={color} type="button" aria-label={`色 ${color}`} aria-pressed={selected} onClick={() => onChange(color)}
            className={`size-7 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 ${ring(selected)}`}
            style={{ backgroundColor: color }} />
        );
      })}
      <label title="ほかの色" className={`relative flex size-7 cursor-pointer items-center justify-center rounded-full focus-within:ring-2 focus-within:ring-amber-400 focus-within:ring-offset-2 ${custom ? ring(true) : "border border-slate-300 bg-white text-slate-500"}`}
        style={custom ? { backgroundColor: value } : undefined}>
        {!custom && <FontAwesomeIcon icon={faPalette} aria-hidden="true" className="size-3.5" />}
        <input type="color" value={value} onChange={(event) => onChange(event.target.value)} aria-label="ほかの色"
          className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
    </div>
  );
}
