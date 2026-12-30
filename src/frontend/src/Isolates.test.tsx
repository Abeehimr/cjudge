import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import Isolates, { useAdminEvents } from "./Isolates";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test("worker heartbeat expires locally without health polling", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", class extends EventTarget { close = vi.fn(); });
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ configured: 1, healthy: 1, working: 0,
    server_time: "2026-09-30T00:00:00Z", workers: [{ slot: 0, state: "Idle", healthy: true, heartbeat_at: "2026-09-30T00:00:00Z",
      started_at: "2026-09-30T00:00:00Z", lease_until: null, submission_id: null, completed: 2, fault: null }] }) });
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(<Isolates />); });
  expect(screen.getByText("1 configured · 1 healthy · 0 working")).toBeTruthy();
  await act(async () => { vi.advanceTimersByTime(90050); });
  expect(screen.getByText("Offline")).toBeTruthy();
  expect(screen.getByText("1 configured · 0 healthy · 0 working")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("boxes share one live connection, late boxes load at once, and the last one closes it", async () => {
  const opened: (EventTarget & { url: string; close: ReturnType<typeof vi.fn>; onopen?: () => void })[] = [];
  vi.stubGlobal("EventSource", class extends EventTarget { close = vi.fn(); constructor(public url: string) { super(); opened.push(this); } });
  const calls = { a: vi.fn().mockResolvedValue(undefined), b: vi.fn().mockResolvedValue(undefined), n: vi.fn().mockResolvedValue(undefined) };
  function Box({ id, network }: { id: keyof typeof calls; network?: boolean }) { return <p>{id}: {useAdminEvents(calls[id], network)}</p>; }
  const view = render(<><Box id="a" /><Box id="n" network /></>);
  expect(opened.map((source) => source.url)).toEqual(["/api/admin/isolates/events", "/api/admin/isolates/events?network=true"]);
  await act(async () => { opened[0].onopen!(); opened[0].dispatchEvent(new Event("refresh")); });
  expect(calls.a).toHaveBeenCalledTimes(1);
  await act(async () => { view.rerender(<><Box id="a" /><Box id="n" network /><Box id="b" /></>); });
  expect(opened).toHaveLength(2);
  expect(calls.b).toHaveBeenCalledTimes(1);
  expect(screen.getByText("b: Live updates connected")).toBeTruthy();
  await act(async () => { opened[0].dispatchEvent(new Event("refresh")); });
  expect([calls.a.mock.calls.length, calls.b.mock.calls.length, calls.n.mock.calls.length]).toEqual([2, 2, 0]);
  view.rerender(<Box id="a" />);
  expect(opened[0].close).not.toHaveBeenCalled();
  expect(opened[1].close).toHaveBeenCalled();
  view.unmount();
  expect(opened[0].close).toHaveBeenCalled();
});
