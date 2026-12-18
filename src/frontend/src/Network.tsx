import { useEffect, useState, useRef } from "react";
import { Link } from "react-router";
import { api } from "./api";
import { useAdminEvents } from "./Isolates";
import type { AdminLab } from "./Lab";

export type Member = { locked: string | null; original: string; changed: string; seen: string | null; missing: boolean; review: boolean };
type Entry = { created_at: string; action: string; detail: { ip?: string; original?: string; last_contact?: string; seconds?: number; reason?: string } };
type Snapshot = { members: Record<string, Member>; history: Entry[]; outage?: string };

export function status(member?: Member) {
  if (member?.locked) return "Locked";
  if (!member?.seen) return "Inactive";
  return member.missing ? "Disconnected" : "Connected";
}

export function Badge({ member }: { member?: Member }) {
  const label = status(member);
  return <div className="flex flex-wrap gap-1">
    <span className={'rounded px-2 ' + (member?.locked ? 'notice-danger' : label === 'Connected' ? 'bg-green-100 text-green-900' : 'bg-gray-100 text-gray-700')}>{label}</span>
    {member?.review && <span className="notice-warning rounded px-2">Review</span>}
  </div>;
}

const labels: Record<string, string> = { network_connected: "Connected", network_locked: "IP changed · locked",
  network_unlocked: "Unlocked", network_gap: "Contact lost", network_return: "Reconnected", lab_binding_released: "Browser released" };

export function Network({ lab, student, update }: { lab: AdminLab; student?: string; update: (data: Snapshot["members"]) => void }) {
  const [view, setView] = useState<Snapshot>(), [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const refresh = useRef(async () => {});
  useEffect(() => {
    let active = true;
    refresh.current = async () => {
      try {
        const data = await api<Snapshot>('/admin/labs/' + lab.id + '/network?offset=' + offset + (student ? '&student_id=' + student : ''));
        if (active) { setView(data); update(data.members); setError(""); }
      } catch (e) { if (active) setError((e as Error).message); }
    };
    void refresh.current();
    return () => { active = false; };
  }, [lab.id, student, offset]);
  useAdminEvents(async () => refresh.current(), true);
  if (error) return <p role="alert">{error}</p>;
  if (!view) return null;
  const alerts = lab.students.filter(s => view.members[s.id]?.locked || view.members[s.id]?.review);
  return <>
    {view.outage && <p className="notice notice-warning">Possible shared outage near {new Date(view.outage).toLocaleString()}. Multiple students lost contact together.</p>}
    {alerts.length > 0 && <details open={alerts.length <= 4} className="notice notice-warning">
      <summary role="status">Network alerts ({alerts.length})</summary>
      {alerts.map(s => {
        const m = view.members[s.id];
        return <p key={s.id}><Link to={`/admin/labs/${lab.id}/students/${s.id}`}>{s.roll_number} · {s.name}</Link> {m.locked ?
          <>Locked · {m.original} to {m.changed} · {new Date(m.locked).toLocaleString()}</> : "Review prolonged or repeated gaps"}</p>;
      })}
    </details>}
    {student && <section className="overflow-auto rounded border bg-white p-3">
      <h2 className="font-semibold">Network activity</h2>
      <p>Gaps show time between server contacts. They do not establish why contact stopped.</p>
      <table className="w-full text-left"><thead><tr><th>Time</th><th>Event</th><th>IP</th><th>Details</th></tr></thead>
        <tbody>{view.history.map(({created_at, action, detail}, i) => <tr key={i} className="border-t">
          <td>{new Date(created_at).toLocaleString()}</td><td>{labels[action]}</td>
          <td>{detail.original && detail.original + " to "}{detail.ip}</td>
          <td>{detail.reason}{detail.last_contact && <>Last contact {new Date(detail.last_contact).toLocaleString()} · {detail.seconds}s</>}</td>
        </tr>)}</tbody></table>
      {offset > 0 && <button onClick={() => setOffset(offset-100)}>Newer events</button>}
      {view.history.length === 100 && <button onClick={() => setOffset(offset+100)}>Older events</button>}
    </section>}
  </>;
}
