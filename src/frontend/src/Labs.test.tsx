import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AdminLabs } from "./AdminLabs";
import { StudentLabs } from "./StudentLabs";
import { renderRoute } from "./testRouter";
import { Announcements } from "./Lab";

let dialogShim = false;
afterEach(() => {
  cleanup(); vi.unstubAllGlobals();
  if (dialogShim) { Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close'); dialogShim = false; }
});
function dialogs() {
  // jsdom does not implement native modal methods.
  if (typeof (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal === 'function') return;
  dialogShim = true;
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } },
  });
}
const summary = { id: "lab", title: "C practice", phase: "Running", starts_at: "2020-01-01T00:00:00Z", ends_at: "2099-01-01T00:00:00Z", server_time: "2026-09-30T00:00:00Z" };
const materials = { ...summary, frozen: false, tasks: [{ position: 1, revision_id: "revision", title: "Addition", statement: "Add two numbers.", maximum_marks: "10", cpu_seconds: 1, wall_seconds: 2, memory_mib: 64, stack_mib: 8 }], pdfs: [], announcements: [] };
test('latest announcement stays visible while older notices use native disclosure', () => {
  const first = { id: '1', body: 'Private old', audience: 'Only you', created_at: '2026-10-01T00:00:00Z' };
  const second = { id: '2', body: 'Lab update', audience: 'Everyone', created_at: '2026-10-02T00:00:00Z' };
  const view = render(<Announcements messages={[first, second]} />);
  expect(screen.getByText('Lab update')).toBeTruthy();
  const older = screen.getByText('Older announcements (1)').closest('details')!;
  expect(older.open).toBe(false);
  fireEvent.click(older.querySelector('summary')!);
  expect(older.open).toBe(true);
  expect(screen.getByText('Private old')).toBeTruthy();
  view.rerender(<Announcements messages={[first, second, { id: '3', body: 'Live notice', created_at: '2026-10-03T00:00:00Z' }]} />);
  expect(screen.getByText('Live notice')).toBeTruthy();
  expect(screen.getByText('Older announcements (2)').closest('details')!.open).toBe(true);
});
class Live extends EventTarget {
  static instances: Live[] = [];
  onopen = null; onerror = null; close = vi.fn();
  constructor() { super(); Live.instances.push(this); }
}
function live() { Live.instances = []; vi.stubGlobal("EventSource", Live); }

test("student enters explicitly; task navigation keeps one live stream; revocation hides materials", async () => {
  live(); let current: typeof materials & { cancelled?: boolean; cancel_reason?: string | null } = materials, bound = false;
  const fetchMock = vi.fn().mockImplementation((path: string) => {
    if (path.endsWith('/enter')) bound = true;
    const denied = path === '/api/labs/lab' && !bound;
    return Promise.resolve({ ok: !denied, status: denied ? 423 : 200,
      json: async () => denied ? { detail: 'Enter lab to bind this browser' } : path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : current });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { router } = renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab');
  fireEvent.click(await screen.findByRole('button', { name: 'Enter lab' }));
  const taskLink = await screen.findByRole('link', { name: '1. Addition' });
  expect(screen.queryByText('Add two numbers.')).toBeNull();
  fireEvent.click(taskLink);
  expect(await screen.findByText('Add two numbers.')).toBeTruthy();
  expect(router.state.location.pathname).toBe('/labs/lab/tasks/revision');
  expect(Live.instances).toHaveLength(1);
  expect(fetchMock).toHaveBeenCalledWith('/api/labs/lab/enter', expect.objectContaining({ method: 'POST', headers: { 'X-CSRF-Token': 'csrf' } }));
  current = { ...materials, frozen: true };
  act(() => Live.instances[0].dispatchEvent(new Event('refresh')));
  expect((await screen.findByText(/Submissions paused/)).className).toContain('notice-danger');
  current = { ...materials, cancelled: true, cancel_reason: 'Attendance violation' };
  act(() => Live.instances[0].dispatchEvent(new Event('refresh')));
  expect((await screen.findByText(/Lab participation cancelled/)).textContent).toContain('Attendance violation');
  act(() => Live.instances[0].dispatchEvent(new Event('denied')));
  expect(screen.queryByText('Add two numbers.')).toBeNull();
  expect(Live.instances[0].close).toHaveBeenCalled();
});

test('bound student task deep link restores statement and upload without entering again', async () => {
  live(); const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : materials }));
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision?offset=100');
  expect(await screen.findByText('Add two numbers.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Submit' })).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/labs/lab/submissions?offset=100&revision_id=revision', expect.anything()));
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/enter'))).toBe(false);
});

test('quick submit appears immediately before logout in student header', async () => {
  live();
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path === '/api/labs' ? [summary] : materials })));
  render(<header><span id="student-header-action" /><button>Log out</button></header>);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab');
  const quick = await screen.findByRole('button', { name: 'Quick submit' });
  expect(quick.parentElement?.nextElementSibling).toBe(screen.getByRole('button', { name: 'Log out' }));
});

test('quick submit shares the selected file, blocks closing during upload, and opens all history after acceptance', async () => {
  live(); dialogs(); let finish!: (response: object) => void;
  const current = { ...materials, admission: { allowed: true, reason: '', code: '', pending: 0, retry_at: null, server_time: summary.server_time } };
  const confirm = vi.fn().mockReturnValue(false); vi.stubGlobal('confirm', confirm);
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (options.method === 'POST') return new Promise((resolve) => { finish = resolve; });
    return Promise.resolve({ ok: true, status: 200, json: async () => path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : current });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { router } = renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision?offset=100');
  fireEvent.change(await screen.findByLabelText(/C file/), { target: { files: [new File(['int main(void){}'], 'main.c')] } });
  screen.getByRole('button', { name: 'Quick submit' }).focus();
  fireEvent.click(screen.getByRole('button', { name: 'Quick submit' }));
  const dialog = await screen.findByRole('dialog', { name: 'Quick submit' });
  expect(document.activeElement).toBe(screen.getByLabelText('Task'));
  expect(screen.getByText('Selected: main.c')).toBeTruthy();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Quick submit' }));
  expect(screen.getByText('Selected: main.c')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Quick submit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  await act(async () => finish({ ok: true, status: 200, json: async () => ({ id: 'submission', filename: 'main.c', accepted_at: summary.server_time }) }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/labs/lab/submissions'));
  expect(router.state.location.search).toBe('');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await screen.findByText(/Accepted main.c/)).toBeTruthy();
  expect(confirm).not.toHaveBeenCalled();
  expect(fetchMock.mock.calls.some(([path]) => path === '/api/labs/lab/submissions?offset=0')).toBe(true);
});

test('an uncertain quick upload retains its key and original revision on the task page after correction and deadline', async () => {
  live(); dialogs();
  const original = { ...materials.tasks[0], previous_revision_ids: [] as string[] };
  let current = { ...materials, tasks: [original], admission: { allowed: true, reason: '', code: '', pending: 0, retry_at: null, server_time: summary.server_time } };
  let attempts = 0;
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (options.method === 'POST') {
      if (++attempts === 1) return Promise.reject(new TypeError('Connection lost'));
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'submission', filename: 'main.c', accepted_at: summary.server_time }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : current });
  });
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision');
  fireEvent.click(await screen.findByRole('button', { name: 'Quick submit' }));
  fireEvent.change(screen.getByLabelText(/C file/), { target: { files: [new File(['int main(void){}'], 'main.c')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  await screen.findByRole('button', { name: 'Retry upload' });
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  current = { ...current, phase: 'Ended', tasks: [{ ...original, revision_id: 'corrected', previous_revision_ids: ['revision'] }],
    admission: { ...current.admission, allowed: false, reason: 'Lab is not running' } };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await screen.findByText(/Task corrected/);
  expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Retry upload' }));
  await screen.findByText(/Accepted main.c/);
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts[0][0]).toBe(posts[1][0]);
  expect(posts[1][0]).toContain('revision_id=revision');
  expect(posts[0][1].headers['Idempotency-Key']).toBe(posts[1][1].headers['Idempotency-Key']);
  expect(posts[0][1].body).toBe(posts[1][1].body);
});

test('cooldown refresh runs once while quick submit is closed and preserves its selected file', async () => {
  live(); dialogs(); vi.useFakeTimers();
  try {
    let allowed = false;
    const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
      json: async () => path === '/api/labs' ? [summary] : { ...materials,
        admission: { allowed, reason: allowed ? '' : 'Submission cooldown', code: allowed ? '' : 'cooldown', pending: 0,
          retry_at: allowed ? null : '2026-09-30T00:00:01Z', server_time: summary.server_time } } }));
    vi.stubGlobal('fetch', fetchMock);
    renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Quick submit' }));
    fireEvent.change(screen.getByLabelText(/C file/), { target: { files: [new File(['int main(void){}'], 'main.c')] } });
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    allowed = true;
    await act(async () => { vi.advanceTimersByTime(1050); });
    fireEvent.click(screen.getByRole('button', { name: 'Quick submit' }));
    expect(screen.getByText('Selected: main.c')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(fetchMock.mock.calls.filter(([path]) => path === '/api/labs/lab')).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});

test('admin student page isolates controls and filters history to the student', async () => {
  live();
  const member = { id: 'student', roll_number: '001A', name: 'Ada', frozen: false, freeze_reason: null, bound_at: null, bound_ip: null, last_ip: null, ip_changed: false };
  const lab = { ...summary, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [member], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: path.endsWith('/freeze') ? 204 : 200,
    json: async () => path === '/api/admin/labs/lab' ? lab : [] }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('prompt', vi.fn().mockReturnValueOnce('').mockReturnValueOnce('Review required'));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students/student');
  fireEvent.click(await screen.findByRole('button', { name: 'Freeze 001A' }));
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/freeze'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Freeze 001A' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/student/freeze', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ reason: 'Review required', frozen: true }), headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  })));
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/submissions?offset=0&account_id=student&order=best', expect.anything());
  expect(screen.queryByText('Save lab settings')).toBeNull();
  expect(screen.queryByLabelText('Student roll number')).toBeNull();
});

test('frozen enrollment shades its row and keeps the reason visible', async () => {
  live();
  const member = { id: 'student', roll_number: '001A', name: 'Ada', frozen: true, freeze_reason: 'Review required',
    bound_at: null, bound_ip: null, last_ip: null, ip_changed: false };
  const lab = { ...summary, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [member], announcements: [] };
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path === '/api/admin/labs/lab' ? lab : [] })));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students');
  expect((await screen.findByText('Frozen by admin · Review required')).closest('tr')?.getAttribute('data-frozen')).toBe('true');
  expect(screen.getByText('Frozen by admin · Review required').className).toContain('notice-warning');
});

test('admin cancellation sends a reason and lab version, then shows the cancelled row', async () => {
  live();
  const member = { id: 'student', roll_number: '001A', name: 'Ada', frozen: false, freeze_reason: null,
    cancelled: false, cancel_reason: '', bound_at: null, bound_ip: null, last_ip: null, ip_changed: false };
  let lab = { ...summary, version: 3, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [member], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (path.endsWith('/cancellation') && options.method === 'PUT') lab = { ...lab, version: 4,
      students: [{ ...member, cancelled: true, cancel_reason: 'Review' }] };
    return Promise.resolve({ ok: true, status: options.method === 'PUT' ? 204 : 200,
      json: async () => path === '/api/admin/labs/lab' ? lab : [] });
  });
  vi.stubGlobal('fetch', fetchMock); vi.stubGlobal('confirm', vi.fn(() => true)); vi.stubGlobal('prompt', vi.fn(() => 'Review'));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students/student');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel 001A' }));
  expect((await screen.findByText('Cancelled by admin · Review')).closest('tr')?.getAttribute('data-cancelled')).toBe('true');
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/student/cancellation', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ version: 3, cancelled: true, reason: 'Review' }),
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  }));
});

test('admin confirms early feedback disclosure and sees the updated setting', async () => {
  live();
  let lab = { ...summary, version: 1, early_feedback_visible: false, strict_ip: false,
    first_released_at: null, tasks: [], pdfs: [], students: [], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (path.endsWith('/early-feedback/visibility') && options.method === 'PUT') lab = { ...lab, version: 2, early_feedback_visible: true };
    return Promise.resolve({ ok: true, status: 200, json: async () => path === '/api/admin/labs/lab' || path.endsWith('/early-feedback/visibility') ? lab : [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('confirm', vi.fn(() => true));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab');
  fireEvent.click(await screen.findByRole('button', { name: 'Early results feedback: Off' }));
  expect(await screen.findByRole('button', { name: 'Early results feedback: On' })).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/early-feedback/visibility', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ version: 1, visible: true }),
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  }));
});

test('browser release shows replacement password to admin', async () => {
  live();
  const member = { id: 'student', roll_number: '001A', name: 'Ada', frozen: false, freeze_reason: null,
    bound_at: '2026-10-01T00:00:00Z', bound_ip: '192.0.2.1', last_ip: '192.0.2.1', ip_changed: false };
  const lab = { ...summary, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [member], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path.endsWith('/release') ? { id: 'student', roll_number: '001A', name: 'Ada', password: 'abc123' }
      : path === '/api/admin/labs/lab' ? lab : [] }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('prompt', vi.fn(() => 'Changed computer'));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students/student');
  fireEvent.click(await screen.findByRole('button', { name: 'Release browser 001A' }));
  expect(await screen.findByText('abc123')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/student/release', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ reason: 'Changed computer' }) }));
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  expect(screen.queryByText('abc123')).toBeNull();
});

test('admin overview omits TA assignments and does not load their options', async () => {
  live(); const lab = { ...summary, version: 1, strict_ip: false, first_released_at: null, compiler_feedback: 'short', tasks: [], pdfs: [], students: [], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200, json: async () => path.endsWith('/marks') || path === '/api/admin/tas' ? [] : lab }));
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab');
  expect(await screen.findByRole('button', { name: 'Save lab settings' })).toBeTruthy();
  expect(fetchMock.mock.calls.every(([path]) => ['/api/admin/labs/lab', '/api/admin/labs/lab/marks'].includes(path))).toBe(true);
  expect(screen.queryByRole('heading', { name: 'Assigned TAs' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Enrollment (0)' })).toBeNull();
});

test('unknown assigned task shows not-found and never offers an upload', async () => {
  live(); vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path === '/api/labs' ? [summary] : materials })));
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/unknown');
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
});

test('unconfirmed source and retry key survive navigation within the lab', async () => {
  live(); vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
  const current = { ...materials, admission: { allowed: true, reason: '', code: '', pending: 0, retry_at: null, server_time: summary.server_time } };
  let attempts = 0;
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (options.method === 'POST') {
      if (++attempts === 1) return Promise.reject(new TypeError('Connection lost'));
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'submission', filename: 'main.c', accepted_at: summary.server_time }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : current });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { router } = renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision?offset=100');
  const file = new File(['int main(void){return 0;}'], 'main.c');
  fireEvent.change(await screen.findByLabelText(/C file/), { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  expect(await screen.findByRole('button', { name: 'Retry upload' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'Overview' }));
  expect(await screen.findByRole('heading', { name: 'Announcements' })).toBeTruthy();
  await act(async () => { await router.navigate(-1); });
  fireEvent.click(await screen.findByRole('button', { name: 'Retry upload' }));
  expect(await screen.findByText(/Accepted main.c/)).toBeTruthy();
  const calls = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(calls[0][1].headers['Idempotency-Key']).toBe(calls[1][1].headers['Idempotency-Key']);
  expect(calls[1][1].body).toBe(file);
  expect(router.state.location.search).toBe('');
  expect(vi.mocked(confirm)).toHaveBeenCalledTimes(2);
});

test('lab navigation blocks dirty settings; refresh preserves typed settings', async () => {
  live(); const lab = { ...summary, phase: 'Draft', starts_at: null, ends_at: null, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [], announcements: [] };
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200, json: async () => path.endsWith('/marks') ? [] : lab })));
  const confirm = vi.fn().mockReturnValue(false); vi.stubGlobal('confirm', confirm);
  const { router } = renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab');
  const title = await screen.findByLabelText('Lab title');
  fireEvent.change(title, { target: { value: 'Unsaved title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await waitFor(() => expect((title as HTMLInputElement).value).toBe('Unsaved title'));
  fireEvent.click(screen.getByRole('link', { name: 'Students' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(router.state.location.pathname).toBe('/admin/labs/lab');
  expect((title as HTMLInputElement).value).toBe('Unsaved title');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('link', { name: 'Students' }));
  expect(await screen.findByRole('heading', { name: 'Enrollment (0)' })).toBeTruthy();
});

test('admin assigns a revision with explicit lab marks', async () => {
  live();
  const option: { position: number; revision_id: string; task_id: string; number: number; maximum_marks: string | null;
    config: { title: string; statement: string; cpu_seconds: number; wall_seconds: number; memory_mib: number } } =
    { position: 0, revision_id: 'revision', task_id: 'task', number: 1, maximum_marks: null,
    config: { title: 'Addition', statement: '', cpu_seconds: 1, wall_seconds: 2, memory_mib: 64 } };
  const latest = { ...option, revision_id: 'latest', number: 2 };
  let lab = { ...summary, phase: 'Draft', starts_at: null, ends_at: null, version: 1, strict_ip: false,
    first_released_at: null, archived_at: null, tasks: [] as typeof option[], pdfs: [], students: [], announcements: [] };
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (path === '/api/admin/labs/lab/tasks' && options.method === 'PUT') lab = { ...lab, version: 2,
      tasks: [{ ...option, maximum_marks: '5.00' }] };
    return Promise.resolve({ ok: true, status: 200, json: async () =>
      path.includes('/task-options?task_id=') ? [latest, option] : path.includes('/task-options?') ? [latest]
      : path === '/api/admin/labs/lab' || path.endsWith('/lab/tasks') ? lab : [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/tasks');
  fireEvent.change(await screen.findByLabelText('Published task'), { target: { value: 'task' } });
  await waitFor(() => expect((screen.getByLabelText('Published revision') as HTMLSelectElement).value).toBe('latest'));
  fireEvent.change(screen.getByLabelText('Published revision'), { target: { value: 'revision' } });
  fireEvent.change(screen.getByLabelText('Maximum marks'), { target: { value: '5.00' } });
  fireEvent.change(screen.getByLabelText('TA maximum'), { target: { value: '10.00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add task' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save task order' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/tasks', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ version: 1, assignments: [{ revision_id: 'revision', maximum_marks: '5.00', ta_maximum: '10.00' }] }) })));
  expect(screen.getByRole('columnheader', { name: 'TA maximum' })).toBeTruthy();
});

test('a scheduled lab enables explicit entry when its start is reached', async () => {
  live(); let scheduled = true;
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({
    ok: path === '/api/labs', status: path === '/api/labs' ? 200 : scheduled ? 403 : 423,
    json: async () => path === '/api/labs' ? [{ ...summary, phase: scheduled ? 'Scheduled' : 'Running' }]
      : { detail: scheduled ? 'Lab materials are hidden until start' : 'Enter lab to bind this browser' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision');
  expect((await screen.findByRole('button', { name: 'Enter lab' }) as HTMLButtonElement).disabled).toBe(true);
  scheduled = false;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Enter lab' }) as HTMLButtonElement).disabled).toBe(false));
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/enter'))).toBe(false);
});

test('removing enrollment from student detail returns to the roster with one confirmation', async () => {
  live(); const member = { id: 'student', roll_number: '001A', name: 'Ada', frozen: false, bound_at: null };
  let lab = { ...summary, phase: 'Draft', starts_at: null, ends_at: null, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [member], announcements: [] };
  const confirm = vi.fn().mockReturnValue(true); vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (options.method === 'DELETE') lab = { ...lab, students: [] };
    return Promise.resolve({ ok: true, status: 200, json: async () => path.startsWith('/api/admin/labs/lab') && !path.includes('/submissions') && !path.endsWith('/marks') ? lab : [] });
  }));
  const { router } = renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students/student');
  fireEvent.click(await screen.findByRole('button', { name: 'Remove student' }));
  expect(await screen.findByRole('heading', { name: 'Enrollment (0)' })).toBeTruthy();
  expect(router.state.location.pathname).toBe('/admin/labs/lab/students');
  expect(confirm).toHaveBeenCalledTimes(1);
});

test('task corrections preserve unconfirmed uploads with the original revision and retry key', async () => {
  live(); vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
  const task = { ...materials.tasks[0], previous_revision_ids: [] as string[] };
  let current = { ...materials, tasks: [task], admission: { allowed: true, reason: '', code: '', pending: 0, retry_at: null, server_time: summary.server_time } };
  let attempts = 0;
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (options.method === 'POST') {
      if (++attempts === 1) return Promise.reject(new TypeError('Connection lost'));
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'submission', filename: 'main.c', accepted_at: summary.server_time }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => path.includes('/submissions') ? [] : path === '/api/labs' ? [summary] : current });
  });
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision');
  fireEvent.change(await screen.findByLabelText(/C file/), { target: { files: [new File(['int main(void){}'], 'main.c')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  await screen.findByRole('button', { name: 'Retry upload' });
  current = { ...current, tasks: [{ ...task, revision_id: 'corrected', previous_revision_ids: ['revision'] }] };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await screen.findByText(/Task corrected/);
  fireEvent.click(screen.getByRole('button', { name: 'Retry upload' }));
  await screen.findByText(/Accepted main.c/);
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts[0][0]).toContain('revision_id=revision');
  expect(posts[1][0]).toContain('revision_id=revision');
  expect(posts[0][1].headers['Idempotency-Key']).toBe(posts[1][1].headers['Idempotency-Key']);
});

test('Stop now confirms and sends the current lab version and audit reason', async () => {
  live();
  let lab = { ...summary, version: 1, strict_ip: false, first_released_at: null, tasks: [], pdfs: [], students: [], announcements: [] };
  const fetch = vi.fn().mockImplementation((path: string) => {
    if (path.endsWith('/stop')) lab = { ...lab, version: 2, phase: 'Ended' };
    return Promise.resolve({ ok: true, status: 200, json: async () => path === '/api/admin/labs/lab' || path.endsWith('/stop') ? lab : [] });
  });
  vi.stubGlobal('fetch', fetch); vi.stubGlobal('confirm', vi.fn().mockReturnValue(true)); vi.stubGlobal('prompt', vi.fn().mockReturnValue('Finished early'));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab');
  const stop = await screen.findByRole('button', { name: 'Stop now' });
  expect(screen.getAllByRole('heading', { name: 'Results and archive' })).toHaveLength(1);
  fireEvent.click(stop);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/admin/labs/lab/stop', expect.objectContaining({ method: 'POST',
    body: JSON.stringify({ version: 1, reason: 'Finished early' }), headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }) })));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop now' })).toBeNull());
});

test('SSE hide-results refresh removes previously visible student source', async () => {
  live(); let visible = true;
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path.endsWith('/details') ? { id: 'submission', filename: 'main.c', source: 'private source', status: 'Passed',
      accepted_at: summary.starts_at, official_marks: '10.00', marks: '10.00', passed: 1, total: 1, history: [], cases: [] }
      : path === '/api/labs' ? [summary] : { ...materials, results_visible: visible, server_time: visible ? '2026-09-30T00:00:00Z' : '2026-09-30T00:00:01Z' } })));
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/submissions/submission');
  expect(await screen.findByText('private source')).toBeTruthy();
  visible = false; act(() => Live.instances[0].dispatchEvent(new Event('refresh')));
  await waitFor(() => expect(screen.queryByText('private source')).toBeNull());
  expect(screen.getByText(/details are hidden/)).toBeTruthy();
  expect(Live.instances).toHaveLength(1);
});


test('archive denial clears student materials and refreshes the assigned list', async () => {
  live(); let archived = false;
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({
    ok: !(archived && path === '/api/labs/lab'), status: archived && path === '/api/labs/lab' ? 404 : 200,
    json: async () => path === '/api/labs' ? archived ? [] : [summary] : path.includes('/submissions') ? [] : archived ? { detail: 'Lab not found' } : materials,
  }));
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<StudentLabs csrf="csrf" />, '/labs/lab/tasks/revision');
  expect(await screen.findByText('Add two numbers.')).toBeTruthy();
  archived = true;
  act(() => Live.instances[0].dispatchEvent(new Event('denied')));
  await waitFor(() => expect(screen.queryByText('Add two numbers.')).toBeNull());
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Enter lab' })).toBeNull());
  expect(Live.instances[0].close).toHaveBeenCalled();
  await waitFor(() => expect(fetchMock.mock.calls.filter(([path]) => path === '/api/labs').length).toBeGreaterThan(1));
});

const rosterMembers = [
  { id: 'ada', roll_number: 'A', name: 'Ada', frozen: false, freeze_reason: null, cancelled: false, cancel_reason: null, bound_at: null, bound_ip: null, last_ip: null, ip_changed: false },
  { id: 'grace', roll_number: 'B', name: 'Grace', frozen: false, freeze_reason: null, cancelled: false, cancel_reason: null, bound_at: null, bound_ip: null, last_ip: null, ip_changed: false },
];
function rosterLab() { return { ...summary, phase: 'Draft', starts_at: null, ends_at: null, version: 1, strict_ip: false,
  first_released_at: null, tasks: [], pdfs: [], students: rosterMembers, announcements: [] }; }

test('saved pre-start revision opens its assigned URL and survives a page reload', async () => {
  live(); const confirm = vi.fn().mockReturnValue(false); vi.stubGlobal('confirm', confirm);
  const task = { position: 1, task_id: 'task', revision_id: 'old', number: 1, maximum_marks: '5.00', ta_maximum: '2.00',
    config: { title: 'Sum', statement: 'Add numbers.', cpu_seconds: 2, wall_seconds: 6, memory_mib: 256 } };
  let current = { ...rosterLab(), tasks: [task] };
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (path === '/api/admin/labs/lab/tasks' && options.method === 'PUT') {
      current = { ...current, version: 2, tasks: [{ ...task, revision_id: 'new', number: 2 }] };
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => path === '/api/admin/labs/lab' || options.method === 'PUT'
      ? current : path === '/api/admin/tasks/task' ? { revisions: [{ id: 'old', number: 1 }, { id: 'new', number: 2 }] } : [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  const view = renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/tasks/old');
  await screen.findByRole('option', { name: 'Revision 2' });
  fireEvent.change(screen.getByLabelText('Published revision'), { target: { value: 'new' } });
  fireEvent.click(screen.getByRole('button', { name: 'Change revision' }));
  await waitFor(() => expect(view.router.state.location.pathname).toBe('/admin/labs/lab/tasks/new'));
  expect(screen.queryByText('Page not found')).toBeNull();
  expect(screen.getByRole('link', { name: 'View library revision and cases' }).getAttribute('href')).toContain('revision=new');
  expect(confirm).not.toHaveBeenCalled();
  view.unmount();
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/tasks/new');
  expect(await screen.findByText('Revision 2')).toBeTruthy();
  expect(screen.queryByText('Page not found')).toBeNull();
});

test('roster status filter follows displayed status and keeps selection through search', async () => {
  live(); const lab = { ...rosterLab(), students: [rosterMembers[0], { ...rosterMembers[1], frozen: true },
    { ...rosterMembers[1], id: 'linus', roll_number: 'C', name: 'Linus', cancelled: true },
    { ...rosterMembers[1], id: 'both', roll_number: 'D', name: 'Both', frozen: true, cancelled: true }] };
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path === '/api/admin/students' ? [] : lab })));
  const { router } = renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students?status=frozen');
  const row = (await screen.findByLabelText('Select B')).closest('tr')!;
  expect(screen.queryByLabelText('Select A')).toBeNull();
  expect(screen.queryByLabelText('Select D')).toBeNull();
  fireEvent.click(screen.getByText('Grace'));
  expect((screen.getByLabelText('Select B') as HTMLInputElement).checked).toBe(true);
  fireEvent.keyDown(row, { key: ' ' });
  expect((screen.getByLabelText('Select B') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText('Grace'));
  fireEvent.change(screen.getByLabelText('Filter roster'), { target: { value: 'Grace' } });
  expect(router.state.location.search).toContain('status=frozen');
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'cancelled' } });
  expect(screen.queryByLabelText('Select B')).toBeNull();
  expect(screen.queryByLabelText('Select C')).toBeNull();
  fireEvent.change(screen.getByLabelText('Filter roster'), { target: { value: '' } });
  expect(screen.getByLabelText('Select C')).toBeTruthy();
  expect(screen.getByLabelText('Select D')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: '' } });
  expect((screen.getByLabelText('Select B') as HTMLInputElement).checked).toBe(true);
  expect(screen.getByLabelText('Select A')).toBeTruthy();
  expect(router.state.location.search).not.toContain('status=');
  fireEvent.click(screen.getByRole('link', { name: 'B' }));
  expect(router.state.location.pathname).toBe('/admin/labs/lab/students/grace');
});

test('CSV roster reports reservation conflicts and closes enrollment after first release', async () => {
  live(); let lab: Omit<ReturnType<typeof rosterLab>, 'first_released_at'> & { first_released_at: string | null } = rosterLab();
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path.includes('/students/import') ? { created: [], existing: ['A'], name_mismatches: [],
      enrolled: [], already_enrolled: ['A'], skipped: [{ roll_number: 'B', lab_id: 'other', lab_title: 'Other lab', phase: 'Running' }] }
      : path === '/api/admin/students' ? [] : lab }));
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students');
  fireEvent.change(await screen.findByLabelText(/Import roster or credentials CSV/), { target: {
    files: [new File(['roll_number,name\nA,Ada\nB,Grace\n'], 'roster.csv', { type: 'text/csv' })] } });
  expect(await screen.findByText(/B: Other lab \(Running\)/)).toBeTruthy();
  lab = { ...lab, phase: 'Results released', first_released_at: '2026-10-14T00:00:00Z' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await waitFor(() => expect((screen.getByLabelText(/Import roster or credentials CSV/) as HTMLInputElement).disabled).toBe(true));
  expect((screen.getByRole('button', { name: 'Find or create and enroll' }).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
});

test('bulk enrollment removal preserves selection across filters and requires confirmation', async () => {
  live(); let lab = rosterLab();
  const fetchMock = vi.fn().mockImplementation((path: string, options: RequestInit) => {
    if (path.endsWith('/students/remove')) {
      const { ids } = JSON.parse(options.body as string);
      lab = { ...lab, version: lab.version + 1, students: lab.students.filter((row) => !ids.includes(row.id)) };
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => path === '/api/admin/students' ? [] : lab });
  });
  vi.stubGlobal('fetch', fetchMock); vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValue(true));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students');
  fireEvent.click(await screen.findByLabelText('Select A'));
  fireEvent.change(screen.getByLabelText('Filter roster'), { target: { value: 'Grace' } });
  fireEvent.click(screen.getByLabelText('Select all visible students'));
  expect(screen.getByText('2 selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove selected' }));
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/students/remove'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove selected' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/remove', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ version: 1, ids: ['ada', 'grace'] }), headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  })));
  expect(await screen.findByText('2 enrollment(s) removed.')).toBeTruthy();
  expect(screen.getByText('0 selected')).toBeTruthy();
});

test('CSV removal previews current identities and rejects stale confirmation until uploaded again', async () => {
  live(); let lab = rosterLab();
  const fetchMock = vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path.includes('/removal-preview') ? { version: lab.version, students: [rosterMembers[0]] } : path === '/api/admin/students' ? [] : lab }));
  vi.stubGlobal('fetch', fetchMock); vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students');
  const file = new File(['roll_number\nA\n'], 'remove.csv', { type: 'text/csv' });
  fireEvent.change(await screen.findByLabelText(/Remove roster CSV/), { target: { files: [file] } });
  expect(await screen.findByText('A · Ada')).toBeTruthy();
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/students/remove'))).toBe(false);
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/removal-preview?version=1', expect.objectContaining({
    body: file, headers: expect.objectContaining({ 'Content-Type': 'text/csv', 'X-CSRF-Token': 'csrf' }),
  }));
  lab = { ...lab, version: 2 };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Lab changed. Upload the CSV again before confirming.');
  expect((screen.getByRole('button', { name: 'Confirm CSV removal' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Remove roster CSV/), { target: { files: [file] } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Confirm CSV removal' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm CSV removal' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/students/remove', expect.objectContaining({
    body: JSON.stringify({ version: 2, ids: ['ada'] }),
  })));
});

test('roster removal controls disappear when the lab starts', async () => {
  live(); let lab = rosterLab();
  vi.stubGlobal('fetch', vi.fn().mockImplementation((path: string) => Promise.resolve({ ok: true, status: 200,
    json: async () => path === '/api/admin/students' ? [] : lab })));
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab/students');
  expect(await screen.findByRole('button', { name: 'Remove selected' })).toBeTruthy();
  lab = { ...lab, phase: 'Running' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh lab' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove selected' })).toBeNull());
  expect(screen.queryByLabelText('Select A')).toBeNull();
  expect(screen.queryByLabelText(/Remove roster CSV/)).toBeNull();
});

test('admin can save or clear blocked IPs during a running lab', async () => {
  live();
  let lab = { ...summary, phase: 'Running', version: 1, strict_ip: false, blocked_ips: ['192.0.2.1'], first_released_at: null, tasks: [], pdfs: [], students: [], announcements: [] };
  const fetchMock = vi.fn(async (path: string, options?: RequestInit) => {
    if (options?.method === 'PUT') {
      lab = { ...lab, version: lab.version + 1, blocked_ips: JSON.parse(String(options.body)).blocked_ips };
    }
    return { ok: true, status: 200, json: async () => path.endsWith('/marks') ? [] : lab };
  });
  vi.stubGlobal('fetch', fetchMock);
  renderRoute(<AdminLabs csrf="csrf" />, '/admin/labs/lab');
  const input = await screen.findByLabelText('Blocked student IPs');
  expect((input as HTMLTextAreaElement).value).toBe('192.0.2.1');
  fireEvent.change(input, { target: { value: '192.0.2.2\n2001:db8::1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save blocked IPs' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/labs/lab/blocked-ips', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ version: 1, blocked_ips: ['192.0.2.2', '2001:db8::1'] })
  })));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save blocked IPs' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save blocked IPs' }));
  await waitFor(() => expect(lab.blocked_ips).toEqual([]));
});

test("strict lab shows network evidence and requires a reason to unlock", async () => {
  live();
  const member = { id: "student", name: "Ada", roll_number: "001A", bound_at: summary.starts_at };
  const lab = { ...summary, version: 1, strict_ip: true, tasks: [], pdfs: [], students: [member], announcements: [] };
  const network = { members: { student: { locked: summary.server_time, original: "192.0.2.1", changed: "192.0.2.2" } },
    history: [{ created_at: summary.server_time, action: "network_locked", detail: { ip: "192.0.2.2" } }] };
  const fetchMock = vi.fn(async (path: string) => ({ ok: true, status: path.endsWith("/unlock") ? 204 : 200,
    json: async () => path.includes("/network?") ? network : path === "/api/admin/labs/lab" ? lab : [] }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("prompt", vi.fn().mockReturnValueOnce(" ").mockReturnValueOnce("Verified"));
  renderRoute(<AdminLabs csrf="csrf" />, "/admin/labs/lab/students/student");
  const unlock = await screen.findByRole("button", {name: "Unlock access"});
  expect(screen.getByText("IP changed · locked")).toBeTruthy();
  expect(screen.getByText("192.0.2.2")).toBeTruthy();
  fireEvent.click(unlock);
  expect(fetchMock.mock.calls.some(([path]) => path.endsWith("/unlock"))).toBe(false);
  fireEvent.click(unlock);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/labs/lab/students/student/unlock",
    expect.objectContaining({method: "POST", body: JSON.stringify({reason: "Verified"})})));
});
