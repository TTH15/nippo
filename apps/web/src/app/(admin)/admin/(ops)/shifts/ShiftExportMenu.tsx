import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/lib/ui/popover";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faDownload } from "@fortawesome/free-solid-svg-icons";

const BUTTON_CLASS = "h-9 w-9 md:w-auto md:px-3 md:py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1";

/** `dispatchOnly`（スマホ）は日別配車の画像だけなので、選択肢を出さずに直接開く。 */
export function ShiftExportMenu({ disabled, dispatchOnly, onSchedule, onDispatch }: {
  disabled?: boolean; dispatchOnly?: boolean; onSchedule(): void; onDispatch(): void;
}) {
  const [open, setOpen] = useState(false);
  if (dispatchOnly) return <button type="button" disabled={disabled} title="日別配車の画像" aria-label="日別配車の画像" onClick={onDispatch} className={BUTTON_CLASS}>
    <FontAwesomeIcon icon={faDownload} className="w-4 h-4" />
  </button>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* スマホは省スペースのためアイコンのみ（PC は従来のラベル付き） */}
      <PopoverTrigger asChild><button
        type="button"
        disabled={disabled}
        title="シフトを画像保存・エクスポート"
        aria-label="シフトを画像保存・エクスポート"
        className={BUTTON_CLASS}
      >
        <FontAwesomeIcon icon={faDownload} className="w-4 h-4" />
        <span className="hidden md:inline">エクスポート</span>
        {/* Font Awesomeのdisplay指定と競合しないよう、矢印の表示制御は外側で行う。 */}
        <span className="hidden md:inline-flex" aria-hidden="true"><FontAwesomeIcon icon={faChevronDown} className="w-3.5 h-3.5" /></span>
      </button></PopoverTrigger>
      <PopoverContent align="end" className="w-40 p-1">
        <button type="button" onClick={() => { setOpen(false); onDispatch(); }} className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">日別配車の画像</button>
        <button
          type="button"
          onClick={() => { setOpen(false); onSchedule(); }}
          className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
        >
          シフト表の画像
        </button>
      </PopoverContent>
    </Popover>
  );
}
