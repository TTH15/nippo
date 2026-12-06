import { useState, type ReactNode } from "react";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { EditorModal } from "@/lib/components/EditorModal";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { Plate } from "./Plate";
import { dateLabel } from "./calendar";
import { clock, conflict, courseHours, courses, drivers, type DriverDay, type Event, type Vehicle } from "./model";

type Props = {
  initial: Event; chooseDriver: boolean; events: Event[]; daysOff: DriverDay[]; children?: ReactNode; cars: Vehicle[]; onClose(): void;
  onSave(event: Event, car?: Vehicle): void; onRemove(id: string): void;
};
const minutes = (time: string) => {
  if (!time) return NaN;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};

export function ScheduleEditor({ initial, chooseDriver, events, daysOff, cars, onClose, onSave, onRemove, children }: Props) {
  const [draft, setDraft] = useState(initial);
  const [allDay, setAllDay] = useState(initial.start === 0 && initial.end === 1440);
  const [from, setFrom] = useState(clock(allDay ? 450 : initial.start));
  const [until, setUntil] = useState(clock(allDay ? 1050 : initial.end === 1440 ? 0 : initial.end));
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [company, setCompany] = useState("");
  const [region, setRegion] = useState("");
  const [classification, setClassification] = useState("");
  const [kana, setKana] = useState("");
  const [serial, setSerial] = useState("");
  const [error, setError] = useState("");
  const exists = events.some(e => e.id === initial.id);
  const [timeOpen, setTimeOpen] = useState(exists || initial.kind === "loan");
  const [customTime, setCustomTime] = useState(false);
  const chooseCourse = (value: string) => {
    update({ value });
    if (!exists && !customTime) {
      const [start, end] = courseHours[value];
      setFrom(clock(start));
      setUntil(clock(end));
    }
  };
  const update = (part: Partial<Event>) => { setDraft({ ...draft, ...part }); setError(""); };
  const save = () => {
    const event = { ...draft, start: allDay ? 0 : minutes(from), end: allDay || until === "00:00" ? 1440 : minutes(until) };
    let newCar: Vehicle | undefined;
    if (adding && draft.kind === "loan") {
      const num = serial.normalize("NFKC").trim();
      if (!company.trim() || !/^(?:\d{1,4}|\d{2}-\d{2})$/.test(num)) return setError("会社名と1〜4桁の車番を入力してください。");
      const number = [region.trim(), classification.trim(), kana.trim(), num].filter(Boolean).join(" ");
      const canonical = (s: string) => s.normalize("NFKC").replace(/[\s-]/g, "");
      const existing = cars.find(c => c.company === company.trim() && canonical(c.number) === canonical(number));
      if (existing) event.value = existing.id;
      else { newCar = { id: crypto.randomUUID(), company: company.trim(), number }; event.value = newCar.id; }
    }
    const problem = conflict(event, events, daysOff);
    if (problem) return setError(problem);
    onSave(event, newCar);
  };
  return <EditorModal title={`${dateLabel(initial.day)}　${chooseDriver ? "" : draft.driver + "　"}${draft.kind === "loan" ? "車両の貸出" : exists ? "シフト編集" : "稼働を追加"}`} variant="shift" onClose={onClose}
    footer={<div className="tl-footer">{exists && <button className="tl-remove" onClick={() => onRemove(initial.id)}>この予定を外す</button>}
      <button className="tl-save" onClick={save}>保存</button></div>}>
    <div className="tl-editor">
      {children}
      {chooseDriver && <div><label>ドライバー</label><CustomSelect ariaLabel="ドライバー" clearable={false} value={draft.driver} options={drivers.map(d => ({value:d,label:d}))} onChange={driver => update({driver})} /></div>}
      {draft.kind === "shift" && <fieldset className="tl-course-options"><legend>コース・便</legend><div className="tl-chips">
        {courses.map(course => <button key={course} aria-pressed={draft.value === course} onClick={() => chooseCourse(course)}>{course}</button>)}
      </div></fieldset>}
      <div>{draft.kind === "shift" && <div className="tl-section"><strong>{allDay ? "終日" : `${from}〜${until === "00:00" ? "24:00" : until}`}</strong>
        <button aria-expanded={timeOpen} aria-controls="tl-edit-time" onClick={() => setTimeOpen(!timeOpen)}>{timeOpen ? "時刻を閉じる" : "時刻を変更"}</button></div>}
      <SmoothCollapse id="tl-edit-time" open={timeOpen} speed="quick"><div className="tl-time-edit"><div className="tl-switch">{["終日","時間指定"].map((name,i) =>
        <button key={name} aria-pressed={allDay === (i === 0)} onClick={() => { setCustomTime(true); setAllDay(i === 0); setError(""); }}>{name}</button>)}</div>
        {!allDay && <div className="tl-input-row"><label>開始<input type="time" value={from} onChange={e => { setCustomTime(true); setFrom(e.target.value); setError(""); }} /></label>
          <label>終了<input type="time" value={until} onChange={e => { setCustomTime(true); setUntil(e.target.value); setError(""); }} /></label></div>}</div></SmoothCollapse></div>
      {draft.kind === "loan" &&
        <div><div className="tl-section"><strong>車両</strong><button onClick={() => { setAdding(!adding); setError(""); }}>{adding ? "候補に戻る" : "他社車両を追加"}</button></div>
        {adding ? <div className="tl-new-car">
          <label>会社名<input list="tl-companies" value={company} onChange={e => setCompany(e.target.value)} /></label>
          <div className="tl-chips">{[...new Set(cars.map(c => c.company).filter(Boolean))].map(c => <button aria-pressed={company === c} key={c} onClick={() => setCompany(c)}>{c}</button>)}</div>
          <label>車番<input aria-label="車番" inputMode="numeric" placeholder="12-34" value={serial} onChange={e => setSerial(e.target.value)} /></label>
          <details><summary>地域・分類・かな</summary><label>地域<input value={region} onChange={e => setRegion(e.target.value)} /></label>
            <div className="tl-chips">{["京都","大阪","なにわ","神戸"].map(r => <button key={r} aria-pressed={region === r} onClick={() => setRegion(r)}>{r}</button>)}</div>
            <div className="tl-input-row"><label>分類<input placeholder="481" value={classification} onChange={e => setClassification(e.target.value)} /></label>
              <label>かな<input placeholder="り" value={kana} onChange={e => setKana(e.target.value)} /></label></div></details>
        </div> : <><input aria-label="車両を検索" placeholder="会社名・車番で検索" value={query} onChange={e => setQuery(e.target.value)} />
          <div className="tl-picks">{cars.filter(c => (c.company + c.number).replace(/[-\s]/g,"").includes(query.normalize("NFKC").replace(/[-\s]/g,""))).map(c =>
            <button className="tl-pick" aria-label={`${c.company || "自社"} ${c.number}`} aria-pressed={draft.value === c.id} key={c.id} onClick={() => update({value:c.id})}><Plate car={c}/></button>)}</div>
          {query && !cars.some(c => (c.company+c.number).replace(/[-\s]/g,"").includes(query.normalize("NFKC").replace(/[-\s]/g,""))) && <p>該当する車両がありません。</p>}</>}
        </div>}
      {error && <p role="alert">{error}</p>}
    </div>
  </EditorModal>;
}
