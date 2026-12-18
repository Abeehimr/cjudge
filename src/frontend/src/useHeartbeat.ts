import { useEffect } from "react";
import { api } from "./api";

export function useHeartbeat(id: string | undefined, csrf: string) {
  useEffect(() => {
    if (!id) return;
    const name = "cjudge-contact-" + id;
    const controller = new AbortController();
    let busy = false, timer: ReturnType<typeof setTimeout>;
    async function send(minAge: number) {
      if (controller.signal.aborted) return;
      try {
        // This timestamp only coalesces tabs. The server never accepts client times.
        const age = Date.now() - Number(localStorage.getItem(name));
        if (age >= 0 && age < minAge) return;
      } catch { /* Storage disabled. */ }
      await api('/labs/' + id + '/heartbeat', {
        method: "POST", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
      }, csrf);
      try { localStorage.setItem(name, String(Date.now())); } catch { /* Storage disabled. */ }
    }
    async function beat(minAge = 8000) {
      if (busy || controller.signal.aborted) return;
      busy = true;
      try {
        if (navigator.locks) await navigator.locks.request(name, { ifAvailable: true }, lock => lock ? send(minAge) : undefined);
        else await send(minAge);
      } catch (error) {
        if ([401, 403, 404, 423].includes((error as {status?: number}).status || 0)) controller.abort();
      } finally { busy = false; }
    }
    function tick() {
      if (controller.signal.aborted) return;
      void beat();
      timer = setTimeout(tick, 10000);
    }
    function resume() { void beat(1000); }
    function background() { if (document.hidden) void beat(12000); }
    function visible() { if (!document.hidden) resume(); }
    timer = setTimeout(tick, Math.random() * 10000);
    window.addEventListener("cjudge-contact", background);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("cjudge-contact", background);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [id, csrf]);
}
