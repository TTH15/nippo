import type { ComponentType } from "react";
import type { QrPoint } from "./capture/qr-geometry";
import type { Draft } from "./model/handoff";
import type { Angle, BaseErrorKind, HandoffInput, Operator, Snapshot, VehicleRecords } from "./model/types";

export type QrResult = { vehicleId: string } | { error: "unknown" | "revoked" | "pending" };
/** どの呼び出しも、失敗時は BaseError を投げる。 */
export type BaseApi = {
  /** 今日・車両・相手・置き場所・最近の履歴。 */
  load(): Promise<Snapshot>;
  /** 1台の履歴・車体写真・傷。続きは before に最後の行の id を渡す。 */
  records(vehicleId: string, before?: string): Promise<VehicleRecords>;
  /** 端末の写真を保存し、保存先を返す。 */
  uploadPhoto(uri: string): Promise<string>;
  /** 写真は path を付けて渡す。同じ requestId は二重に記録しない。 */
  record(input: HandoffInput): Promise<void>;
  resolveQr(data: string): Promise<QrResult>;
  addKey(vehicleId: string, label: string): Promise<void>;
  retireKey(vehicleId: string, keyId: string): Promise<void>;
  closeDamage(vehicleId: string, damageId: string, as: "repaired" | "mistake"): Promise<void>;
};

export type OutboxItem = { input: HandoffInput; operator: Operator; savedAt: number; status: "sending" | BaseErrorKind };
/** アプリを閉じても残すもの。入力中の受渡しは、入力した本人が入り直したときだけ戻す。 */
export type Saved = { outbox: OutboxItem[]; drafts: { operatorId: string; items: Record<string, Draft> } | null };

/** 端末と通信の差し替え口。実機は src/device、プレビューは scripts/base-preview が渡す。 */
export type BasePlatform = {
  api: BaseApi;
  storage: { load(): Promise<Saved | null>; save(saved: Saved): Promise<void> };
  now(): number;
  newId(): string;
  /** パスキーでの確認。やめたときは null。再開では、画面を隠す前の担当者を渡す。 */
  signIn(resumeId?: string): Promise<Operator | null>;
  signOut(): void;
  call(phone: string): void;
  isOnline(): boolean;
  subscribeOnline(listener: () => void): () => void;
  Viewfinder: ComponentType<{ angle: Angle | "extra" }>;
  /** 側面を真横から撮れているか。message が出ている間は撮らせない。allow は長く止まったときだけ渡る。 */
  useSideShot(active: boolean, side: "left" | "right" | null, frontTaken: boolean): { message: string | null; allow?: () => void; markFront(): void };
  takePhoto(angle: Angle | "extra"): Promise<string>;
  /** 枠いっぱいのカメラ。QRの四隅は取れた端末だけ渡す。paused の間は読まない。 */
  QrScanner: ComponentType<{ paused: boolean; onRead: (data: string, corners?: QrPoint[]) => void }>;
};
