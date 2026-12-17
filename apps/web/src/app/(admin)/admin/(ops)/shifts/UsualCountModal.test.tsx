// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UsualCountModal } from "./UsualCountModal";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("scrollTo", vi.fn());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const button = (label: string) => [...document.querySelectorAll("button")]
  .find((item) => item.getAttribute("aria-label") === label || item.textContent === label)!;
const click = (label: string) => act(async () => { button(label).click(); });
const show = (count: number, onSave: (count: number) => Promise<void>, onClose = vi.fn()) => {
  act(() => root.render(<UsualCountModal courseName="豊中" count={count} onSave={onSave} onClose={onClose} />));
  return onClose;
};

it("人数を減らして保存し、1人より少なくはできない", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = show(2, onSave);
  await click("1人減らす");
  expect(button("1人減らす").disabled).toBe(true);
  await click("保存");
  expect(onSave).toHaveBeenCalledExactlyOnceWith(1);
  expect(onClose).toHaveBeenCalledOnce();
});

it("失敗したら閉じず、選んだ人数のまま保存し直せる", async () => {
  const onSave = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(undefined);
  const onClose = show(2, onSave);
  await click("1人増やす");
  await click("保存");
  expect(onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await click("保存");
  expect(onSave).toHaveBeenLastCalledWith(3);
  expect(onClose).toHaveBeenCalledOnce();
});

it("変えていなければ送信しない", async () => {
  const onSave = vi.fn();
  const onClose = show(2, onSave);
  await click("保存");
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});
