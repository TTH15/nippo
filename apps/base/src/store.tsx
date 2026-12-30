import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { dayOf } from "./model/date";
import { createDraft, latestHandoffId, type Draft, type Mode } from "./model/handoff";
import { BaseError, type BaseErrorKind, type HandoffInput, type Operator, type Photo, type Snapshot, type Vehicle, type VehicleRecords } from "./model/types";
import type { BasePlatform, OutboxItem, Saved } from "./platform";

export type { OutboxItem } from "./platform";
export const IDLE_MS = 5 * 60_000;
export const STALE_DAYS = 7;
const REFRESH_MS = 60_000;
/** 写真の閲覧URL（10分）が切れる前に取り直す。 */
const RECORDS_MS = 8 * 60_000;

export type Load = { status: "loading" | "ready" } | { status: "error"; kind: BaseErrorKind };
/** latest は、読んだ時点で一覧が示していた最新の受渡し。変わったら読み直す。 */
export type Records = VehicleRecords & { status: "loading" | "ready" | "error"; latest: string | null; at: number };
/** 待てば送れる可能性があるもの。ほかは入力し直すか破棄するかを本人が選ぶ。 */
export const waiting = (status: OutboxItem["status"]) => status === "offline" || status === "failed";

const kindOf = (e: unknown): BaseErrorKind => e instanceof BaseError ? e.kind : "failed";
const isLocal = (photo: Photo) => !!photo.uri && !/^https?:/.test(photo.uri);

function useBaseState(platform: BasePlatform) {
  const [restored, setRestored] = useState(false);
  const [operator, setOperator] = useState<Operator | null>(null);
  const [locked, setLocked] = useState(false);
  const [data, setData] = useState<Snapshot | null>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [records, setRecords] = useState<Record<string, Records>>({});
  const [drafts, setDraftState] = useState<Record<string, Draft>>({});
  const [stored, setOutbox] = useState<OutboxItem[]>([]);
  // 同じ端末を使う別の会社の未送信は、件数も中身も見せない（記録は端末に残る）
  const outbox = stored.filter(i => operator && i.operator.orgId === operator.orgId);
  const [unsaved, setUnsaved] = useState(false);
  const [online, setOnline] = useState(platform.isOnline());
  // 送信や保存が古い一覧を見ないよう、ref を正とする
  const saved = useRef<Saved>({ outbox: [], drafts: null });
  const writing = useRef<Promise<unknown>>(Promise.resolve());
  const sending = useRef(new Set<string>());
  const dataRef = useRef(data); dataRef.current = data;
  const activeRef = useRef<string | null>(null);
  const touched = useRef(platform.now());
  const loadId = useRef(0);

  const active = operator && !locked ? operator.id : null;
  activeRef.current = active;

  const persist = useCallback(() => {
    const next = writing.current.then(() => platform.storage.save(saved.current)).then(() => setUnsaved(false), () => setUnsaved(true));
    writing.current = next;
    return next;
  }, [platform]);
  const updateOutbox = useCallback((change: (items: OutboxItem[]) => OutboxItem[]) => {
    saved.current = { ...saved.current, outbox: change(saved.current.outbox) };
    setOutbox(saved.current.outbox);
  }, []);
  const updateDrafts = useCallback((operatorId: string, change: (items: Record<string, Draft>) => Record<string, Draft>) => {
    const items = change(saved.current.drafts?.operatorId === operatorId ? saved.current.drafts.items : {});
    saved.current = { ...saved.current, drafts: { operatorId, items } };
    setDraftState(items);
  }, []);

  useEffect(() => {
    void platform.storage.load().then(value => {
      if (!value) return;
      // 送信の途中で終わったものは、届いたか分からない。同じ requestId で送り直せば二重にならない
      saved.current = { ...value, outbox: value.outbox.map(i => i.status === "sending" ? { ...i, status: "failed" } : i) };
      setOutbox(saved.current.outbox);
    }).catch(() => setUnsaved(true)).finally(() => setRestored(true));
  }, [platform]);
  // 文字の入力ごとには書かない
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => void persist(), 400);
    return () => clearTimeout(timer);
  }, [restored, drafts, stored, persist]);

  /** ログインが切れたら画面を隠す。本人が再開すれば続きから使える。 */
  const failed = useCallback((e: unknown) => {
    const kind = kindOf(e);
    if (kind === "ended" && activeRef.current) setLocked(true);
    return kind === "ended" ? "failed" as const : kind;
  }, []);

  const reload = useCallback(async (): Promise<Snapshot | null> => {
    const id = ++loadId.current;
    setLoad({ status: "loading" });
    try {
      const next = await platform.api.load();
      if (id !== loadId.current) return null;
      dataRef.current = next;
      setData(next); setLoad({ status: "ready" });
      return next;
    } catch (e) {
      const kind = failed(e);
      if (id === loadId.current) setLoad({ status: "error", kind });
      return null;
    }
  }, [platform, failed]);

  const loadRecords = useCallback(async (vehicleId: string, before?: string) => {
    const session = activeRef.current;
    if (!session || !dataRef.current) return;
    const latest = latestHandoffId(dataRef.current, vehicleId);
    setRecords(r => ({ ...r, [vehicleId]: { ...(r[vehicleId] ?? { handoffs: [], next: null, damages: [], contact: null, at: 0 }), latest, status: "loading" } }));
    try {
      const page = await platform.api.records(vehicleId, before);
      if (activeRef.current !== session) return;
      setRecords(r => {
        const old = r[vehicleId];
        // 続きを読んでいる間に読み直していたら、古い続きは足さない
        if (before && old?.next !== before) return r;
        return { ...r, [vehicleId]: before && old ? { ...old, status: "ready", handoffs: [...old.handoffs, ...page.handoffs], next: page.next } : { ...page, status: "ready", latest, at: platform.now() } };
      });
      // ほかの端末の記録に気づいたら、一覧もそろえる
      if (!before && (page.handoffs[0]?.id ?? null) !== latest) void reload();
    } catch (e) {
      failed(e);
      setRecords(r => r[vehicleId] ? { ...r, [vehicleId]: { ...r[vehicleId], status: "error", at: platform.now() } } : r);
    }
  }, [platform, failed, reload]);

  const send = useCallback(async (requestId: string): Promise<OutboxItem["status"] | "sent"> => {
    const find = () => saved.current.outbox.find(i => i.input.requestId === requestId);
    const change = (value: (item: OutboxItem) => OutboxItem) => updateOutbox(items => items.map(i => i.input.requestId === requestId ? value(i) : i));
    if (!find()) return "sent";
    if (sending.current.has(requestId)) return "sending";
    sending.current.add(requestId);
    change(i => ({ ...i, status: "sending" }));
    // 送っている途中で交代・ロックしたら止める。次の担当者のログインでは送らない
    const mine = () => { if (activeRef.current !== find()?.operator.id) throw new BaseError("failed"); };
    // 1枚ごとに保存先を控え、途中で切れても残りから続ける
    const upload = async () => {
      for (const photo of find()?.input.photos ?? []) {
        if (photo.path || !photo.uri) continue;
        mine();
        const path = await platform.api.uploadPhoto(photo.uri);
        change(i => ({ ...i, input: { ...i.input, photos: i.input.photos.map(p => p.uri === photo.uri ? { ...p, path } : p) } }));
      }
    };
    try {
      const earlier = !!find()?.input.photos.some(p => p.path && isLocal(p));
      await upload();
      try {
        mine();
        await platform.api.record(find()!.input);
      } catch (e) {
        // 先に送った写真は、長く使われないと片付けられる。端末に残っている写真から1度だけ送り直す
        if (kindOf(e) !== "photos" || !earlier) throw e;
        change(i => ({ ...i, input: { ...i.input, photos: i.input.photos.map(p => isLocal(p) ? { ...p, path: undefined } : p) } }));
        await upload();
        mine();
        await platform.api.record(find()!.input);
      }
      // 先に読み直す。「記録しました」のあとに古い持ち主が見える間を作らない
      await reload();
      updateOutbox(items => items.filter(i => i.input.requestId !== requestId));
      return "sent";
    } catch (e) {
      const kind = failed(e);
      // 入力し直す画面は「いまの記録」を見せるので、最新を読んでから出す
      if (!waiting(kind) && kind !== "forbidden") await reload();
      change(i => ({ ...i, status: kind }));
      return kind;
    } finally {
      sending.current.delete(requestId);
    }
  }, [platform, failed, reload, updateOutbox]);

  // 先に端末へ残してから送る。送れなくても入力は失わない。
  const submit = useCallback(async (input: HandoffInput) => {
    if (!operator) throw new Error("operator required");
    updateOutbox(items => [...items, { input, operator, savedAt: platform.now(), status: "sending" }]);
    updateDrafts(operator.id, ({ [input.vehicleId]: _, ...rest }) => rest);
    await persist();
    return send(input.requestId);
  }, [operator, persist, platform, send, updateDrafts, updateOutbox]);

  useEffect(() => platform.subscribeOnline(() => setOnline(platform.isOnline())), [platform]);
  useEffect(() => {
    if (!active) return;
    touched.current = platform.now();
    const timer = setInterval(() => { if (platform.now() - touched.current >= IDLE_MS) setLocked(true); }, 1000);
    return () => clearInterval(timer);
  }, [active, platform]);
  // 画面を隠している間は通信しない（無操作の時間がサーバー側で延びてしまう）。
  // 未送信は、記録した本人の分だけを、入り直したとき・電波が戻ったとき・1分ごとに送る
  useEffect(() => {
    if (!active) return;
    const run = async () => {
      // 端末が眠っていた間に時間が過ぎていたら、通信せずに隠す
      if (platform.now() - touched.current >= IDLE_MS) { setLocked(true); return; }
      if (online) for (const i of saved.current.outbox) {
        if (activeRef.current !== active) return;
        if (i.operator.id === active && waiting(i.status)) await send(i.input.requestId);
      }
      if (activeRef.current === active) await reload();
    };
    void run();
    if (!online) return;
    const timer = setInterval(() => void run(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [online, active, platform, send, reload]);

  const edit = (change: (items: Record<string, Draft>) => Record<string, Draft>) => { if (operator) updateDrafts(operator.id, change); };
  const today = dayOf(platform.now());
  return {
    platform, restored, operator, locked, active, data, load, records, drafts, outbox, unsaved, online, today, reload, loadRecords, submit, send,
    touch: () => { touched.current = platform.now(); },
    async signIn(): Promise<"ok" | "cancelled" | "other"> {
      const resuming = locked && operator ? operator : null;
      let person: Operator | null;
      try { person = await platform.signIn(resuming?.id); }
      catch (e) { if (kindOf(e) === "different") return "other"; throw e; }
      if (!person) return "cancelled";
      if (resuming && person.id !== resuming.id) return "other";
      updateDrafts(person.id, items => items);
      setOperator(person); setLocked(false);
      return "ok";
    },
    // 未送信は記録した人の名前のまま端末に残し、入力中のものは次の人へ渡さない
    signOut() {
      loadId.current++;
      platform.signOut();
      saved.current = { ...saved.current, drafts: null };
      setOperator(null); setLocked(false); setDraftState({}); setData(null); setRecords({}); setLoad({ status: "loading" });
    },
    /** 鍵・傷の変更。成功したら画面をそろえる。失敗は呼び出し側で示す。 */
    async change(vehicleId: string, action: () => Promise<void>) {
      try { await action(); } catch (e) { failed(e); throw e; }
      await Promise.all([reload(), loadRecords(vehicleId)]);
    },
    openDraft(vehicle: Vehicle, mode: Mode) {
      if (data) edit(d => ({ ...d, [vehicle.id]: createDraft(data, vehicle, mode, today, platform.newId()) }));
    },
    putDraft(draft: Draft) { edit(d => ({ ...d, [draft.vehicleId]: draft })); },
    dropDraft(vehicleId: string) { edit(({ [vehicleId]: _, ...rest }) => rest); },
    dropOutbox(requestId: string) { updateOutbox(items => items.filter(i => i.input.requestId !== requestId)); },
  };
}

export type Store = ReturnType<typeof useBaseState>;
const Context = createContext<Store | null>(null);

export function BaseProvider({ platform, children }: { platform: BasePlatform; children: ReactNode }) {
  return <Context.Provider value={useBaseState(platform)}>{children}</Context.Provider>;
}
export function useBase() {
  const store = useContext(Context);
  if (!store) throw new Error("BaseProvider required");
  return store;
}
/** 一覧・詳細・受渡しは読み込みが済んでから表示する。 */
export function useLoaded() {
  const store = useBase();
  const { data } = store;
  if (!data) throw new Error("data required");
  return { ...store, data, person: (id: string | null) => data.people.find(p => p.id === id) ?? null };
}
/** 開いている車両の履歴・写真・傷。一覧の最新が変わったときと、写真のURLが切れる前に読み直す。 */
export function useRecords(vehicleId: string): Records | null {
  const { data, records, loadRecords, active, platform } = useLoaded();
  const entry = records[vehicleId] ?? null, latest = latestHandoffId(data, vehicleId);
  const stale = !entry || entry.latest !== latest || (entry.status === "ready" && platform.now() - entry.at > RECORDS_MS);
  useEffect(() => { if (active && stale) void loadRecords(vehicleId); }, [active, stale, vehicleId, loadRecords]);
  return entry;
}
