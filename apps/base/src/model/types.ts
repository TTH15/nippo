import type { VehiclePlateData } from "@repo/core/types";

export type Angle = "front" | "right" | "rear" | "left";
/** 接写に付ける傷の印。x・y は、その向きの車体写真の左上を 0,0、右下を 1,1 とした位置。 */
export type DamageMark = { angle: Angle; x: number; y: number; isNew: boolean; note: string };
/** path は保存済みの写真の保存先。uri が null なのは、一覧用の内容で閲覧URLをまだ受け取っていない写真。 */
export type Photo = { angle: Angle | "extra"; uri: string | null; path?: string; mark?: DamageMark };
export type VehicleKey = { id: string; label: string };
export type Person = {
  id: string;
  name: string;
  /** 車体写真を必須にするか。Web 側で人ごとに決め、Base は従うだけ。 */
  photoRequired: boolean;
  /** 今は働いていない人。履歴と返却には出すが、渡す相手には出さない。 */
  active?: boolean;
};
export type Operator = { id: string; name: string; orgId: string };
export type Vehicle = {
  id: string;
  plate: VehiclePlateData;
  model: string;
  condition: "ok" | "broken" | "maintenance";
  /** Web で登録した、止めている理由。 */
  conditionReason?: string | null;
  borrowed: { company: string; until: string } | null;
  /** 月額で紐付いた車。返却予定日を持たない。 */
  monthly: boolean;
  keys: VehicleKey[];
  /** 稼働中のドライバー。Base は読むだけで終了させない。 */
  workingPersonId: string | null;
  /** ドライバーがハコ虎で最後に登録した駐車場所。 */
  parked: { placeId: string; slotId: string | null; at: string } | null;
};
export type Place = { id: string; name: string; slots: { id: string; label: string }[] };
/** startsAt は「08:30」の2桁表記。並べ替えに使う。 */
export type Assignment = { vehicleId: string; personId: string; startsAt: string; untilOn: string };

/** 受渡し1回。from / to の null は会社。行は更新せず、訂正は correctsId を持つ新しい行で行う。 */
export type HandoffInput = {
  requestId: string;
  vehicleId: string;
  from: string | null;
  to: string | null;
  vehicleMoved: boolean;
  keyIds: string[];
  handedAt: string;
  placeId: string | null;
  slotId: string | null;
  dueBackOn: string | null;
  /** 渡すときに相手が画面で確認したか。返却では使わない。 */
  acknowledged: boolean;
  note: string;
  photos: Photo[];
  /** 画面で見ていた最新の受渡し。サーバーの最新と違えば競合になる。 */
  expectedLatestId: string | null;
  correctsId: string | null;
  correctionReason: string;
  /** 訂正のうち、記録そのものの取り消し。 */
  cancelled: boolean;
};
export type Handoff = Omit<HandoffInput, "requestId" | "expectedLatestId"> & {
  id: string;
  receivedAt: string;
  operatorName: string;
  /** 記録したときの車庫と区画の名前。車庫を消しても読めるように残る。 */
  placeName?: string | null;
};
/** 台帳にある、直していない傷。新しい傷は、since（前回の写真）から foundAt までの間に発生した。 */
export type Damage = {
  id: string;
  angle: Angle;
  x: number;
  y: number;
  uri: string | null;
  viewPath: string;
  viewUri: string | null;
  isNew: boolean;
  note: string;
  foundAt: string;
  operatorName: string;
  /** 前回の写真がなければ null（時期は分からない）。 */
  since: string | null;
  /** その間の持ち主。null は会社。 */
  holders: ({ id: string; name: string } | null)[];
};
/** 1台の履歴。新しい順。写真の閲覧URLは10分で切れる。contact は、いま車を持っている人の電話番号。 */
export type VehicleRecords = { handoffs: Handoff[]; next: string | null; damages: Damage[]; contact: { personId: string; phone: string } | null };
export type Snapshot = {
  vehicles: Vehicle[];
  people: Person[];
  places: Place[];
  assignments: Assignment[];
  /** 記録した順。持ち主は時刻ではなくこの順で決める（端末の時計はずれる）。 */
  handoffs: Handoff[];
};
/**
 * ended=ログインが切れた different=再開した人が違う stopped=故障・整備中 photos=車体写真が足りない
 * missing=相手・鍵・車庫などがなくなった duplicate=同じ名前がある invalid=内容が通らない
 */
export type BaseErrorKind = "offline" | "conflict" | "forbidden" | "failed" | "ended" | "different" | "stopped" | "photos" | "missing" | "duplicate" | "invalid";
export class BaseError extends Error {
  constructor(public kind: BaseErrorKind, message: string = kind) { super(message); }
}
