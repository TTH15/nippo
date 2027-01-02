// 拡張子は .tsx のままにする。.ts にすると、Metro が .ios.tsx より先にこの空の実体を選ぶ。
import type { ShiftWidgetProps } from "./shiftDays";
// 実体は ShiftWidget.ios.tsx / ShiftWidget.android.tsx。Webのプレビューとテストでは何も出さない。
export const setShiftWidget = (_entries: { date: Date; props: ShiftWidgetProps }[]): void => {};
