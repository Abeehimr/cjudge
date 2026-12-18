import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useHeartbeat } from "./useHeartbeat";

test("heartbeat staggers, coalesces tabs, resumes and stops", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  const send = vi.fn(async () => new Response(null, {status: 204}));
  vi.stubGlobal("fetch", send);
  const tabs = renderHook(() => { useHeartbeat("lab", "csrf"); useHeartbeat("lab", "csrf"); });
  try {
    await vi.advanceTimersByTimeAsync(4999);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10001);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.length).toBeGreaterThan(2);
    tabs.unmount();
    send.mockClear();
    await vi.advanceTimersByTimeAsync(20000);
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    localStorage.clear();
  }
});
