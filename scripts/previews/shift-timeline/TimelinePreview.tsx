import { useCallback, useMemo, useRef, useState, type CSSProperties } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faAngleLeft, faAngleRight, faPlus } from "@fortawesome/free-solid-svg-icons";
import { AdminPreviewLayout } from "@/app/preview/driver-leases/AdminPreviewLayout";
import { EditorModal } from "@/lib/components/EditorModal";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { DatePicker } from "@/lib/components/DatePicker";
import { todayJST } from "@/lib/date";
import { addDays, parseISO } from "date-fns";
import { adjacentPeriod, dateKey, dateLabel, periods, periodTitle, shortDate, visibleDays, type Period } from "./calendar";
import { captureShiftImage } from "@/lib/captureShiftImage";
import { ImageExportDialog } from "@/lib/components/ImageExportDialog";
import { ShiftExportBoard } from "@/app/(admin)/admin/(ops)/shifts/ShiftExportBoard";
import { ShiftExportDialog } from "@/app/(admin)/admin/(ops)/shifts/ShiftExportDialog";
import { MonthYearPicker } from "@/lib/components/MonthYearPicker";
import { CustomDates } from "./CustomDates";
import { SHIFT_PAGE_DAYS, ShiftRangePages } from "@/app/(admin)/admin/(ops)/shifts/ShiftRangePages";
import { ShiftExportMenu } from "@/app/(admin)/admin/(ops)/shifts/ShiftExportMenu";
import { exportDayChrome, type ShiftExportCell, type ShiftExportData, type ShiftExportVehicle } from "@/lib/shiftExport/data";
import { externalPlateData } from "@/lib/shiftExport/externalPlate";
import { usePreviewRuntime } from "../kernel/runtime";
import { DayHeadcount, NoVehiclePlate, courseCellSurface, shiftDayTone } from "@/app/(admin)/admin/(ops)/shifts/ShiftGridPresentation";
import { ScheduleEditor } from "./ScheduleEditor";
import { Plate } from "./Plate";
import { courseHours, courses, dayStaffing, driverGroups, drivers, seedLeaveRequests, requestedOff, duration, vehicleRuns, fleet, seed, type DriverDay, type Event, type Kind, type Vehicle } from "./model";
import "./timeline.css";

const recordTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const sizes = { small: "小", medium: "標準", large: "大" } as const;
type BoardSize = keyof typeof sizes;
const courseColors: Record<string, string> = { "豊中": "#0f766e", "吹田集配": "#84cc16", "午後集荷": "#f59e0b" };
const sizeKey = "hakotora_preview_shift_timeline_size";

function readSize(): BoardSize {
  try {
    const saved = localStorage.getItem(sizeKey);
    if (saved === "small" || saved === "large") return saved;
  } catch { /* ストレージが使えない場合も画面内で切り替えられる。 */ }
  return "medium";
}

function courseLabels(shifts: Event[]) {
  const labels: string[] = [];
  let previousCourse: string | undefined;
  for (const shift of shifts) {
    const cycle = /^(.*) (C\d+)$/.exec(shift.value);
    if (cycle && cycle[1] === previousCourse) {
      labels[labels.length - 1] += "・" + cycle[2];
    } else {
      labels.push(shift.value);
    }
    previousCourse = cycle?.[1];
  }
  return labels;
}

export default function TimelinePreview() {
  const { store } = usePreviewRuntime();
  const writable = store.role === "admin";
  const [events,setEvents] = useState(seed);
  const [leaveRequests, setLeaveRequests] = useState(seedLeaveRequests);
  const daysOff = useMemo(() => leaveRequests.filter(request => !request.releasedAt), [leaveRequests]);
  const [showHistory, setShowHistory] = useState(false);
  const [release, setRelease] = useState<DriverDay | null>(null);
  const [cars,setCars] = useState(fleet);
  const [mode, setMode] = useState<Period>("week");
  const [axis,setAxis] = useState<"driver"|"vehicle">("driver");
  const [day, setDay] = useState("2026-11-29");
  const [customEnd, setCustomEnd] = useState(day);
  const [datePage, setDatePage] = useState(0);
  const [returnRange, setReturnRange] = useState<{ mode: Period; anchor: string; page: number } | null>(null);
  const [edit,setEdit] = useState<Event | null>(null);
  const [picked,setPicked] = useState("");
  const [exportView, setExportView] = useState<"schedule" | "dispatch" | null>(null);
  const [dispatchDay, setDispatchDay] = useState(day);
  const [dispatchFilter, setDispatchFilter] = useState("全員");
  const [size, setSize] = useState<BoardSize>(readSize);
  const changeSize = (next: BoardSize) => {
    setSize(next);
    try { localStorage.setItem(sizeKey, next); } catch { /* 画面内の設定は維持する。 */ }
  };
  const dispatchBoard = useRef<HTMLDivElement>(null);
  const days = useMemo(() => visibleDays(day, mode, customEnd), [day, mode, customEnd]);
  const pageDays = useMemo(() => days.slice(datePage * SHIFT_PAGE_DAYS, (datePage + 1) * SHIFT_PAGE_DAYS), [days, datePage]);
  const title = periodTitle(days);
  const periodRequests = leaveRequests.filter(request => request.day >= days[0] && request.day <= days[days.length - 1])
    .sort((a, b) => a.day.localeCompare(b.day) || a.driver.localeCompare(b.driver, "ja"));
  const byDate = useMemo(() => {
    const grouped = new Map<string, Event[]>();
    for (const event of [...events].sort((a, b) => a.start - b.start)) {
      const entries = grouped.get(event.day);
      if (entries) entries.push(event);
      else grouped.set(event.day, [event]);
    }
    return grouped;
  }, [events]);
  const today = todayJST();
  const columns = useMemo(() => pageDays.map(d => {
    const entries = byDate.get(d) ?? [];
    return { d, entries, today: d === today, tone: shiftDayTone(d, today), staffing: dayStaffing(entries, cars) };
  }), [pageDays, byDate, today, cars]);
  const todays = byDate.get(day) ?? [];
  const carOf = (e: Event) => cars.find(c => c.id === e.value)!;
  const active = todays.filter(e => duration(e) !== "終日");
  const startHour = Math.min(6,...active.map(e => Math.floor(e.start/60)));
  const endHour = Math.max(20,...active.map(e => Math.ceil(e.end/60)));
  const span = (endHour-startHour)*60;
  const ticks = Array.from({length:endHour-startHour+1}, (_,i) => startHour+i);
  const setDate = (date: string) => {
    if (mode === "custom") setCustomEnd(dateKey(addDays(parseISO(date), days.length - 1)));
    setDatePage(0);
    setDay(date);
    setReturnRange(null);
  };
  const changePeriod = (next: Period) => {
    if (next === mode) return;
    if (mode === "day" && returnRange?.mode === next) {
      setDay(returnRange.anchor);
      setDatePage(returnRange.page);
    } else {
      setDatePage(0);
      if (next === "custom") {
        setDay(days[0]);
        setCustomEnd(days[days.length - 1]);
      }
    }
    setReturnRange(null);
    setMode(next);
  };
  const openDay = (date: string, driver = "") => {
    setReturnRange({ mode, anchor: day, page: datePage });
    setDatePage(0);
    setDay(date);
    setPicked(driver);
    setMode("day");
    if (driver) setAxis("driver");
  };
  const add = (kind: Kind, driver: string, vehicle?: string, date = day) => {
    setEdit({ id: crypto.randomUUID(), day: date, driver, kind, value: kind === "loan" ? vehicle ?? cars[0].id : courses[0],
      start:kind === "loan" ? 0 : courseHours[courses[0]][0], end:kind === "loan" ? 1440 : courseHours[courses[0]][1] });
  };
  const editCell = (driver: string, date: string, shifts: Event[], off: boolean) => {
    if (!writable) return openDay(date, driver);
    if (off) return setRelease({ driver, day: date });
    if (shifts.length) setEdit(shifts[0]);
    else add("shift", driver, undefined, date);
  };
  const cellEvents = edit && mode !== "day" ? (byDate.get(edit.day) ?? []).filter(e => e.driver === edit.driver) : [];
  const save = (event: Event, car?: Vehicle) => {
    if (!writable) return;
    if (car) setCars(previous => [car,...previous]);
    setEvents(prev => [...prev.filter(e => e.id !== event.id),event]); setEdit(null);
  };
  const exportData = useMemo<ShiftExportData | null>(() => {
    if (!exportView) return null;
    const dates = exportView === "dispatch" ? [dispatchDay] : days;
    const entries = dates.map(date => byDate.get(date) ?? []);
    const vehicle = (id: string): ShiftExportVehicle => {
      const car = cars.find(c => c.id === id)!;
      return car.company ? { kind: "external", company: car.company, number: car.number }
        : { kind: "fleet", plate: { ...externalPlateData(car.number), id } };
    };
    const rows = driverGroups.flatMap(group => group.drivers.map(name => ({
      driverId: name, name, leaseMode: group.label === "月額リース" ? "MONTHLY" as const : "DAILY" as const,
      cells: entries.map((items, i): ShiftExportCell => {
        const shifts = items.filter(e => e.driver === name && e.kind === "shift");
        const loans = vehicleRuns(items.filter(e => e.driver === name && e.kind === "loan"));
        const off = requestedOff(daysOff, name, dates[i]);
        if (!shifts.length && !loans.length) return { kind: off ? "off" : "rest" };
        return { kind: "timeline", requestedOff: off,
          labels: courseLabels(shifts).map(label => ({ label, color: courseColors[label.split(" ")[0]] ?? "#64748b" })),
          runs: loans.length ? loans.map(e => ({ vehicle: vehicle(e.value), time: loans.length > 1 ? duration(e) : undefined })) : [{ vehicle: { kind: "none" } }],
        };
      }),
    })));
    const working = entries.map(items => new Set(items.filter(e => e.kind === "shift").map(e => e.driver)));
    return {
      title: exportView === "dispatch" ? "日別配車　" + periodTitle(dates) : "シフト表　" + [...new Set(dates.map(date => date.slice(0, 4) + "年"))].join("〜"), subtitle: "",
      days: dates.map((date, i) => {
        const items = entries[i];
        const { count, balance } = dayStaffing(items, cars);
        const used = new Set(items.filter(e => e.kind === "loan").map(e => e.value));
        return { iso: date, label: shortDate(date), ...exportDayChrome(date), workingCount: count, surplus: balance.surplus,
          freePlates: cars.filter(c => !c.company && !used.has(c.id)).map(c => c.number).sort((a, b) => a.localeCompare(b, "ja")),
        };
      }),
      rows: exportView === "dispatch" && dispatchFilter !== "全員" ? rows.filter(r => working[0].has(r.name) === (dispatchFilter === "稼働")) : rows,
      unassigned: working.map(ids => drivers.filter(d => !ids.has(d)).join("、")),
    };
  }, [exportView, dispatchDay, dispatchFilter, days, byDate, cars, daysOff]);
  const generateDispatch = useCallback(async () => {
    if (!dispatchBoard.current || !exportData) throw new Error("日別配車を表示できませんでした。");
    return captureShiftImage(dispatchBoard.current);
  }, [exportData]);
  function lane(items: Event[], kind: Kind, label: string, vehicleAxis: boolean) {
    return <div className="tl-lane" aria-label={label} style={{backgroundSize:`${100/(ticks.length-1)}% 100%`}}>
      {items.map(e => {
        const car = kind === "loan" ? carOf(e) : null;
        const name = !car ? e.value : vehicleAxis ? e.driver : `${car.company ? car.company + " · " : ""}${car.number.split(" ").at(-1)}`;
        const tooltip = `${e.driver}　${car ? [car.company,car.number].filter(Boolean).join(" ") : e.value}　${duration(e)}`;
        const left = Math.max(startHour*60,e.start), right = Math.min(endHour*60,e.end);
        return <button key={e.id} disabled={!writable} title={tooltip} aria-label={tooltip}
          className={`tl-block ${kind === "shift" ? "tl-course" : car?.company ? "tl-external" : "tl-fleet"}`}
          style={{left:`${100*(left-startHour*60)/span}%`,width:`calc(${100*(right-left)/span}% - 2px)`}}
          onClick={() => setEdit(e)}><strong>{name}</strong><small>{duration(e)}</small></button>;
      })}
    </div>;
  }
  const plus = (label: string, fn: () => void) => writable && <button className="tl-plus" aria-label={label} title={label} onClick={fn}><FontAwesomeIcon icon={faPlus}/></button>;
  return <AdminPreviewLayout pathname="/admin/shifts" onReset={() => store.reset()} noticeLabel="シフト表プレビュー · 架空データ">
    <div className="tl-page">
      <header className="admin-toolbar tl-toolbar">
        <div className="admin-toolbar-row admin-toolbar-heading">
          <h1>シフト表</h1>
          <div className="admin-toolbar-group">
            {writable && <div className="tl-chips"><button onClick={() => setShowHistory(true)}>希望休の履歴</button></div>}
            <div className="tl-sizes" role="group" aria-label="表示サイズ"><span aria-hidden="true">表示サイズ</span>
              {(Object.keys(sizes) as BoardSize[]).map(key =>
                <button key={key} aria-pressed={size === key} onClick={() => changeSize(key)}>{sizes[key]}</button>)}
            </div>
            <ShiftExportMenu onSchedule={() => setExportView("schedule")} onDispatch={() => {
              setDispatchDay(day); setDispatchFilter("全員"); setExportView("dispatch");
            }} />
          </div>
        </div>
        <div className="admin-toolbar-row">
          <div className="tl-switch tl-period-switch" role="group" aria-label="表示期間">
            {(Object.keys(periods) as (keyof typeof periods)[]).map(period => (
              <button key={period} aria-pressed={mode === period} onClick={() => changePeriod(period)}>{periods[period]}</button>
            ))}
          </div>
          <div className="tl-dates">
            <button aria-label="前の期間" onClick={() => setDate(adjacentPeriod(days, mode, -1))}><FontAwesomeIcon icon={faAngleLeft}/></button>
            {mode === "custom" ? <CustomDates start={day} end={customEnd} title={title} onApply={(start, end) => {
              setDay(start); setCustomEnd(end); setDatePage(0); setReturnRange(null);
            }} /> : mode === "month" ? <MonthYearPicker size="sm" className="tl-calendar-date" value={{ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }}
              onChange={({ year, month }) => setDate(dateKey(new Date(year, month - 1, 1)))} /> :
              <DatePicker ariaLabel="基準日を選択" value={parseISO(day)} displayFormat={`'${title}'`} className="tl-calendar-date"
                onChange={date => { if (date) setDate(dateKey(date)); }}/>}
            <button aria-label="次の期間" onClick={() => setDate(adjacentPeriod(days, mode, 1))}><FontAwesomeIcon icon={faAngleRight}/></button>
          </div>
          {mode === "day" && <div className="admin-toolbar-group">
            <DayHeadcount {...columns[0].staffing} />
            <div className="tl-switch">
              <button aria-pressed={axis === "driver"} onClick={() => setAxis("driver")}>ドライバー別</button>
              <button aria-pressed={axis === "vehicle"} onClick={() => setAxis("vehicle")}>車両別</button>
            </div>
          </div>}
        </div>
      </header>
      {exportView === "schedule" && exportData && <ShiftExportDialog data={exportData} fileBase={`シフト表_${days[0]}_${days.at(-1)}`} formatDate={shortDate} onClose={() => setExportView(null)} />}
      {exportView === "dispatch" && exportData && <>
        <div aria-hidden="true" inert className="pointer-events-none fixed -left-[10000px] top-0 w-max">
          <div ref={dispatchBoard} className="w-max"><ShiftExportBoard data={{ ...exportData, unassigned: [""] }} options={{ staffing: true, plates: false }} /></div>
        </div>
        <ImageExportDialog title="日別配車を画像にする" filename={`dispatch_${dispatchDay}_${dispatchFilter}`} pageCount={1} generate={generateDispatch} onClose={() => setExportView(null)}>
          <DatePicker ariaLabel="画像にする日付" value={parseISO(dispatchDay)} onChange={date => { if (date) setDispatchDay(dateKey(date)); }} displayFormat="yyyy/M/d（E）" />
          <div className="tl-chips" role="group" aria-label="画像の対象">{["全員", "稼働", "未割当"].map(filter => <button key={filter} aria-pressed={dispatchFilter === filter} onClick={() => setDispatchFilter(filter)}>{filter}</button>)}</div>
        </ImageExportDialog>
      </>}
      <ShiftRangePages page={datePage} count={days.length} label={periodTitle(pageDays)} onChange={setDatePage} />
      {mode === "day" ? <>
        <div className="tl-scroll" role="region" aria-label="時間帯の予定" tabIndex={0}>
          <div className="tl-dayboard" data-size={size}>
            <div className="tl-line tl-scale"><div className="tl-side">{axis === "driver" ? "ドライバー" : "車両"}</div>
              <div className="tl-ruler">{ticks.slice(0,-1).map(h => <span key={h}>{h}:00</span>)}</div></div>
            {axis === "driver" ? drivers.map(driver => <section key={driver} className={picked === driver ? "tl-highlight" : ""}>
              <div className="tl-line"><div className="tl-side"><strong>{driver}</strong><div>{requestedOff(daysOff, driver, day)
                ? writable ? <button className="tl-off-action" onClick={() => setRelease({ driver, day })} aria-label={driver + "の希望休を解除"}>希望休</button> : "希望休"
                : <>シフト{plus(`${driver}のシフトを追加`,() => add("shift",driver))}</>}</div></div>
                {lane(todays.filter(e => e.driver === driver && e.kind === "shift"),"shift",driver+"のシフト",false)}</div>
              <div className="tl-line"><div className="tl-side tl-sub"><div>車両{plus(`${driver}の車両貸出を追加`,() => add("loan",driver))}</div></div>
                {lane(todays.filter(e => e.driver === driver && e.kind === "loan"),"loan",driver+"の車両",false)}</div>
            </section>) : cars.map(car => <section className="tl-line" key={car.id}>
              <div className="tl-side tl-car"><Plate car={car}/>{plus(car.number+"の貸出を追加",() => add("loan",drivers[0],car.id))}</div>
              {lane(todays.filter(e => e.kind === "loan" && e.value === car.id),"loan",car.number+"の貸出",true)}</section>)}
          </div>
        </div>
        <div className="tl-legend"><span className="course">シフト</span><span className="fleet">自社車両</span><span className="external">他社車両</span></div>
      </> : <div className="tl-scroll" key={pageDays[0] + mode} role="region" aria-label="期間の予定" tabIndex={0}>
        <div className="tl-half" data-size={size} style={{ "--days": pageDays.length } as CSSProperties}><h3>シフト表　{title}</h3>
          <table aria-label="ドライバー別シフト表"><thead><tr><th scope="col">ドライバー</th>
            {columns.map(({ d, today, tone, staffing }) => <th key={d} scope="col" className={tone.header} data-today={today || undefined}>
              <button onClick={() => openDay(d)}>{shortDate(d)}</button>
              <DayHeadcount {...staffing} />
            </th>)}
          </tr></thead>
          {driverGroups.map(group => <tbody key={group.label}>
            <tr className="tl-group"><th colSpan={pageDays.length + 1} scope="rowgroup"><span>{group.label} <small>{group.drivers.length}人</small></span></th></tr>
            {group.drivers.map(driver => <tr key={driver}><th scope="row">{driver}</th>{columns.map(({ d, entries, today, tone }) => {
              const items = entries.filter(e => e.driver === driver);
              const shifts = items.filter(e => e.kind === "shift"), loans = vehicleRuns(items.filter(e => e.kind === "loan"));
              const off = requestedOff(daysOff, driver, d);
              const action = !writable ? "時間帯" : off ? "希望休を解除" : shifts.length ? "シフトを編集" : "稼働を追加";
              return <td key={d} className={tone.body} data-today={today || undefined} data-rest={off ? "requested" : items.length ? undefined : "rest"}>
                <button title={action} aria-label={`${dateLabel(d)} ${driver}の${action}`} onClick={() => editCell(driver, d, shifts, off)}>
                  {off && <span className="tl-rest-label">希望休</span>}
                  {courseLabels(shifts).map((label, index) => <span key={index} className="tl-course-chip" style={courseCellSurface(courseColors[label.split(" ")[0]] ?? "#64748b")}>{label}</span>)}
                  {loans.map(e => <span className="tl-half-car" key={e.id}>{loans.length > 1 && <small>{duration(e)}</small>}<Plate car={carOf(e)} overview/></span>)}
                  {!loans.length && (shifts.length ? <span className="tl-half-car" style={{ maxWidth: "var(--plate)" }}><NoVehiclePlate /></span> : !off && <span className="tl-rest-label">休</span>)}
                </button>
              </td>;
            })}</tr>)}
          </tbody>)}</table></div>
      </div>}
      {release && writable && <ConfirmDialog open title="希望休の解除" message={`${dateLabel(release.day)}　${release.driver}さんの希望休を解除しますか？`}
        confirmLabel="解除する" onClose={() => setRelease(null)}
        onConfirm={() => {
          const releasedAt = new Date().toISOString();
          setLeaveRequests(prev => prev.map(r => r.driver === release.driver && r.day === release.day && !r.releasedAt
            ? { ...r, releasedAt, releasedBy: "プレビュー管理者" } : r));
        }}/>}
      {showHistory && writable && <EditorModal title="希望休の履歴" variant="shift" onClose={() => setShowHistory(false)}>
        <p className="tl-history-period">{title}</p>
        {periodRequests.length === 0 ? <p>この期間の希望休はありません。</p> :
          <ul className="tl-history">{periodRequests.map(r => <li key={r.day + r.driver}>
            <strong>{dateLabel(r.day)}　{r.driver}</strong>
            <div>申請　<time dateTime={r.requestedAt}>{recordTime.format(new Date(r.requestedAt))}</time>　{r.driver}</div>
            {r.releasedAt && <div>解除　<time dateTime={r.releasedAt}>{recordTime.format(new Date(r.releasedAt))}</time>　{r.releasedBy}</div>}
          </li>)}</ul>}
      </EditorModal>}
      {edit && writable && <ScheduleEditor chooseDriver={mode === "day" && axis === "vehicle"} key={edit.id} initial={edit} events={events} daysOff={daysOff} cars={cars} onSave={save} onClose={() => setEdit(null)}
        onRemove={id => {setEvents(prev => prev.filter(e => e.id !== id)); setEdit(null);}}>
        {cellEvents.length > 0 && <div className="tl-chips" role="group" aria-label="この日の予定">
          {cellEvents.map(e => <button key={e.id} type="button" aria-pressed={edit.id === e.id} onClick={() => setEdit(e)}>
            {e.kind === "shift" ? e.value : carOf(e).number}　{duration(e)}
          </button>)}
          <button type="button" onClick={() => add("shift", edit.driver, undefined, edit.day)}>稼働を追加</button>
          <button type="button" onClick={() => add("loan", edit.driver, undefined, edit.day)}>車両を追加</button>
        </div>}
      </ScheduleEditor>}

    </div>
  </AdminPreviewLayout>;
}
