import { useEffect, useRef, useState } from "react";
import { api } from "./api";

type Listener = { refresh: () => void; status: (text: string) => void };
type Stream = { listeners: Set<Listener>; status: string; refreshed: boolean; close: () => void };
// Browsers cap connections per site, so every box on a page shares one stream per URL.
const streams = new Map<string, Stream>();

function openStream(url: string): Stream {
  let source: EventSource, timer: ReturnType<typeof setTimeout> | undefined;
  const stream: Stream = { listeners: new Set(), status: "", refreshed: false,
    close: () => { source.close(); clearTimeout(timer); if (streams.get(url) === stream) streams.delete(url); } };
  function setStatus(text: string) { stream.status = text; stream.listeners.forEach((listener) => listener.status(text)); }
  function connect() {
    source = new EventSource(url);
    source.onopen = () => setStatus("Live updates connected");
    source.onerror = () => setStatus("Updates reconnecting…");
    source.addEventListener("refresh", () => { stream.refreshed = true; stream.listeners.forEach((listener) => listener.refresh()); });
    source.addEventListener("denied", () => { stream.close(); setStatus("Login expired. Sign in again."); window.dispatchEvent(new Event("cjudge-session-expired")); });
    source.addEventListener("reconnect", () => { source.close(); setStatus("Updates reconnecting…"); timer = setTimeout(connect, 3000); });
  }
  connect();
  streams.set(url, stream);
  return stream;
}

export function useAdminEvents(refresh: () => Promise<void>, network = false) {
  const callback = useRef(refresh); callback.current = refresh;
  const [connection, setConnection] = useState("");
  useEffect(() => {
    let stopped = false, busy = false, again = false;
    async function load() {
      if (busy) { again = true; return; }
      busy = true;
      try { do { again = false; if (!stopped) await callback.current(); } while (again && !stopped); }
      finally { busy = false; }
    }
    const url = "/api/admin/isolates/events" + (network ? "?network=true" : "");
    const stream = streams.get(url) ?? openStream(url);
    const listener: Listener = { refresh: () => { void load(); }, status: setConnection };
    stream.listeners.add(listener);
    setConnection(stream.status);
    if (stream.refreshed) void load(); // The server sends its first refresh only when a stream opens.
    return () => { stopped = true; stream.listeners.delete(listener); if (!stream.listeners.size) stream.close(); };
  }, [network]);
  return connection;
}

type Worker = { slot: number; state: string; healthy: boolean; heartbeat_at: string | null; started_at: string | null;
  lease_until: string | null; submission_id: string | null; generation_job_id?: string | null; tester_source_id?: string | null; completed: number; fault: string | null };
type Snapshot = { configured: number; healthy: number; working: number; server_time: string; workers: Worker[] };

export default function Isolates() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [error, setError] = useState("");
  async function refresh() {
    try { setSnapshot(await api<Snapshot>("/admin/isolates")); setError(""); }
    catch (e) { setError((e as Error).message); }
  }
  const connection = useAdminEvents(refresh);
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!snapshot) return;
    const serverTime = Date.parse(snapshot.server_time), started = performance.now();
    const deadlines = snapshot.workers.filter((row) => row.state !== "Offline").map((row) => {
      const heartbeat = row.heartbeat_at ? Date.parse(row.heartbeat_at) + 90000 : serverTime;
      return (row.state === "Judging" || row.state === "Generating" || row.state === "Testing") && row.lease_until ? Math.min(heartbeat, Date.parse(row.lease_until)) : heartbeat;
    });
    if (!deadlines.length) return;
    const timer = setTimeout(() => {
      const now = serverTime + performance.now() - started;
      setSnapshot((old) => old !== snapshot ? old : { ...snapshot, server_time: new Date(now).toISOString(), workers: snapshot.workers.map((row) => {
        if (row.heartbeat_at && (Date.parse(row.heartbeat_at) + 90000 <= now ||
            (row.state === "Judging" || row.state === "Generating" || row.state === "Testing") && row.lease_until && Date.parse(row.lease_until) <= now))
          return { ...row, state: "Offline", healthy: false, submission_id: null };
        return row;
      }) });
    }, Math.max(0, Math.min(...deadlines) - serverTime) + 20);
    return () => clearTimeout(timer);
  }, [snapshot]);
  return <section className="space-y-3 rounded border bg-white p-4">
    <h1 className="text-xl font-semibold">Isolates</h1>
    <p>{connection}</p><button onClick={() => { void refresh(); }}>Refresh isolates</button>
    {error && <p role="alert" className="notice notice-danger">{error}</p>}
    {snapshot && <><p>{snapshot.configured} configured · {snapshot.workers.filter((row) => row.healthy).length} healthy · {snapshot.workers.filter((row) => (row.state === "Judging" || row.state === "Generating" || row.state === "Testing")).length} working</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
        <th>Instance</th><th>Status</th><th>Work</th><th>Last heartbeat</th><th>Completed since restart</th><th>Fault</th>
      </tr></thead><tbody>{snapshot.workers.map((row) => <tr key={row.slot} className="border-t">
        <td>{row.slot + 1}</td><td><span className={row.state === "Faulted" || row.state === "Offline" ? "notice-danger rounded px-2" : ""}>{row.state}</span></td>
        <td>{row.tester_source_id ? `Tester ${row.tester_source_id}` : row.generation_job_id ? `Generation ${row.generation_job_id}` : row.submission_id || "—"}</td><td>{row.heartbeat_at ? new Date(row.heartbeat_at).toLocaleString() : "Unavailable"}</td>
        <td>{row.completed}</td><td>{row.fault || "—"}</td>
      </tr>)}</tbody></table></div>
      <p className="text-sm">Set CJUDGE_SANDBOX_INSTANCES and CJUDGE_JUDGE_MEMORY_LIMIT in .env, then recreate the worker service.</p>
    </>}
  </section>;
}
