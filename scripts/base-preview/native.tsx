// React Native の画面をブラウザに出すための表示アダプター。OS の動作（カメラ・パスキー・キーボード）は検証しない。
// ハコ虎側（scripts/mobile-preview/native.tsx）と違い、2面表示を確かめるため ScrollView を実際にスクロールさせる。
import React, { useEffect, useRef, useState } from "react";
import { createAnimated } from "../preview-animated";
export { AccessibilityInfo } from "../preview-animated";
type Props = any;
export const Platform = { OS: "web" };
export const useWindowDimensions = () => {
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => { const f = () => setSize({ width: innerWidth, height: innerHeight }); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return { ...size, scale: 1, fontScale: 1 };
};
const css = (style: any = {}) => {
  const { lineHeight, transform, ...rest } = style;
  return { ...rest, ...(lineHeight !== undefined ? { lineHeight: `${lineHeight}px` } : {}), ...(transform ? { transform: transform.map((t: any) => Object.entries(t).map(([k, v]) => `${k}(${v})`).join(" ")).join(" ") } : {}) };
};
const aria = (p: Props) => ({
  "aria-label": p.accessibilityLabel, role: p.accessibilityRole === "header" ? "heading" : p.accessibilityRole === "image" ? "img" : p.accessibilityRole,
  "aria-level": p.accessibilityRole === "header" ? 2 : undefined, "aria-checked": p.accessibilityState?.checked, "aria-selected": p.accessibilityRole === "tab" ? p.accessibilityState?.selected : undefined,
  "aria-current": p.accessibilityRole === "button" && p.accessibilityState?.selected ? true : undefined, "aria-live": p.accessibilityLiveRegion, "data-testid": p.testID,
});
/** 大きさの通知。Animated の部品も同じ View を使う。 */
export const useLayout = (onLayout?: (e: any) => void) => {
  const ref = useRef<HTMLDivElement>(null), latest = useRef(onLayout); latest.current = onLayout;
  useEffect(() => {
    if (!latest.current || !ref.current) return;
    const element = ref.current, tell = () => latest.current?.({ nativeEvent: { layout: { x: 0, y: 0, width: element.clientWidth, height: element.clientHeight } } });
    const observer = new ResizeObserver(tell); observer.observe(element); tell();
    return () => observer.disconnect();
  }, []);
  return ref;
};
export const View = ({ children, className = "", style, onStartShouldSetResponderCapture, onLayout, pointerEvents, ...p }: Props) => {
  const ref = useLayout(onLayout);
  return <div ref={ref} {...aria(p)} className={`rn-view ${className}`} style={{ ...css(style), pointerEvents }} onPointerDownCapture={onStartShouldSetResponderCapture}>{children}</div>;
};
export const Animated = createAnimated(View);
export const KeyboardAvoidingView = ({ behavior: _, ...p }: Props) => <View {...p} />;
export const Text = ({ children, className = "", style, numberOfLines, ...p }: Props) => <span {...aria(p)} className={`rn-text ${numberOfLines === 1 ? "truncate" : ""} ${className}`} style={css(style)}>{children}</span>;
export const Pressable = ({ children, className = "", style, onPress, disabled, ...p }: Props) => <button type="button" {...aria(p)} className={`rn-view rn-button ${className}`} style={css(style)} disabled={disabled}
  onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onPress?.({ nativeEvent: { locationX: e.clientX - r.left, locationY: e.clientY - r.top } }); }}>{children}</button>;
export const TextInput = ({ onChangeText, accessibilityLabel, multiline, placeholderTextColor: _, textAlignVertical: __, className = "", ...p }: Props) => {
  const props = { ...p, className: `rn-input ${className}`, "aria-label": accessibilityLabel, onChange: (e: any) => onChangeText?.(e.target.value) };
  return multiline ? <textarea {...props} /> : <input {...props} />;
};
export const ScrollView = ({ children, style, contentContainerStyle, testID }: Props) => <div className="rn-scroll" data-testid={testID} style={css(style)}><div className="rn-view" style={css(contentContainerStyle)}>{children}</div></div>;
export const ActivityIndicator = ({ size, color }: Props) => <span role="status" aria-label="処理中" className="rn-spinner" style={{ width: size === "large" ? 32 : 18, height: size === "large" ? 32 : 18, color }} />;
export const Image = ({ source, style, resizeMode, accessible, accessibilityLabel, onLoad }: Props) => {
  const src = source?.uri ?? source;
  if (style?.tintColor) { const { tintColor, ...rest } = style; return <span aria-hidden="true" style={{ ...css(rest), backgroundColor: tintColor, maskImage: `url("${src}")`, maskSize: "100% 100%", maskRepeat: "no-repeat" }} />; }
  return <img src={src} alt={accessible === false ? "" : accessibilityLabel ?? ""} style={{ ...css(style), objectFit: resizeMode }} onLoad={e => onLoad?.({ nativeEvent: { source: { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight } } })} />;
};
export function Modal({ visible, transparent, children, onRequestClose, accessibilityLabel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => previous?.focus();
  }, [visible]);
  if (!visible) return null;
  return <div ref={ref} role="dialog" aria-modal="true" aria-label={accessibilityLabel} tabIndex={-1} className="rn-view" onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onRequestClose?.(); } }} style={{ position: "fixed", inset: 0, zIndex: 30, outline: "none", background: transparent ? undefined : "#fff" }}>{children}</div>;
}

/** 端末の時計の行。ブラウザには無い。 */
export const StatusBar = (_: { barStyle?: string; hidden?: boolean }) => null;
