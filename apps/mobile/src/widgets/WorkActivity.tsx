// 拡張子は .tsx のままにする。.ts にすると、Metro が .ios.tsx より先にこの空の実体を選ぶ。
export type WorkActivityProps = { startedAt: number; startLabel: string; finishUrl: string };
export type WorkActivity = { list(): { end(): Promise<void> }[]; start(props: WorkActivityProps): void };
// 実体は WorkActivity.ios.tsx（Live Activity）。Androidは通知で出す（workDisplay.ts）。
export const workActivity: WorkActivity | null = null as WorkActivity | null;
