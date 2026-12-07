import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scheduleIdlePrefetch } from "./idlePrefetch";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("先読みは本文の通信と分けて遅らせ、離脱時は取り消せる", () => {
  const task = vi.fn();
  const cancel = scheduleIdlePrefetch(task);
  expect(task).not.toHaveBeenCalled();
  vi.advanceTimersByTime(599);
  expect(task).not.toHaveBeenCalled();
  cancel();
  vi.runAllTimers();
  expect(task).not.toHaveBeenCalled();
  scheduleIdlePrefetch(task);
  vi.runAllTimers();
  expect(task).toHaveBeenCalledTimes(1);
});

it.each([{ saveData: true }, { effectiveType: "2g" }, { effectiveType: "slow-2g" }])("節約・低速回線では先読みしない: %j", connection => {
  vi.stubGlobal("navigator", { connection });
  const task = vi.fn();
  scheduleIdlePrefetch(task);
  vi.runAllTimers();
  expect(task).not.toHaveBeenCalled();
});

it("idle callback待ちで離脱しても実行しない", () => {
  let idle!: IdleRequestCallback;
  const cancelIdle = vi.fn();
  vi.stubGlobal("requestIdleCallback", vi.fn(callback => { idle = callback; return 1; }));
  vi.stubGlobal("cancelIdleCallback", cancelIdle);
  const task = vi.fn();
  const cancel = scheduleIdlePrefetch(task);
  vi.runAllTimers();
  expect(task).not.toHaveBeenCalled();
  cancel();
  idle({} as IdleDeadline);
  expect(task).not.toHaveBeenCalled();
  expect(cancelIdle).toHaveBeenCalledWith(1);
});
