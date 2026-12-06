import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";

// 通常の月表示は1枚に収め、長い期間だけを分けて描画する。
export const SHIFT_PAGE_DAYS = 31;

export function ShiftRangePages({ page, count, label, onChange }: {
  page: number; count: number; label: string; onChange(page: number): void;
}) {
  if (count <= SHIFT_PAGE_DAYS) return null;
  const last = Math.ceil(count / SHIFT_PAGE_DAYS) - 1;
  const buttonClass = "size-9 rounded border border-slate-300 bg-white disabled:opacity-30";
  return <nav aria-label="日付のページ" className="flex items-center justify-center gap-3 py-1 text-xs text-slate-700">
    <button type="button" aria-label="前の日付ページ" disabled={page === 0} className={buttonClass} onClick={() => onChange(page - 1)}><FontAwesomeIcon icon={faChevronLeft} /></button>
    <span aria-live="polite">{label}（{page + 1} / {last + 1}）</span>
    <button type="button" aria-label="次の日付ページ" disabled={page === last} className={buttonClass} onClick={() => onChange(page + 1)}><FontAwesomeIcon icon={faChevronRight} /></button>
  </nav>;
}
