"use client";

import { cn } from "@/lib/ui/utils";

/** 押すとその場で切り替わる設定に使う。選んでから保存する項目は CheckboxField。 */
export function ToggleSwitch({ label, checked, onCheckedChange, disabled = false, className }: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onCheckedChange(!checked)}
    className={cn("flex size-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:cursor-default", className)}>
    <span aria-hidden="true" className={cn("inline-flex h-5 w-9 items-center rounded-full transition-colors duration-150 motion-reduce:transition-none", checked ? "bg-slate-800" : "bg-slate-300", disabled && "opacity-50")}>
      <span className={cn("size-4 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </span>
  </button>;
}
