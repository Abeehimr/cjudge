export async function api<T>(path: string, options: RequestInit = {}, csrf?: string): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { ...(options.body instanceof File ? { "Content-Type": "text/csv" } : options.body ? { "Content-Type": "application/json" } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}), ...options.headers },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new CustomEvent("cjudge-session-expired", {detail: data.detail?.message || data.detail}));
    throw Object.assign(new Error(typeof data.detail === "string" ? data.detail : data.detail?.message || `Request failed (${response.status})`),
      { status: response.status, code: data.detail?.code, retry_at: data.detail?.retry_at });
  }
  return response.status === 204 ? undefined as T : response.json();
}
