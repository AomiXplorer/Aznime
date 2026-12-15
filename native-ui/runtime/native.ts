type Reply = { id: number; value?: unknown; error?: string };
declare global {
  var AznimeNative: { postMessage(data: string): void; onmessage: ((event: MessageEvent<string>) => void) | null } | undefined;
  var __NATIVE_UI_DEV__: boolean;
}
const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
let sequence = 0;
let installed = false;

export function receiveNative(reply: Reply) {
  const task = pending.get(reply.id);
  if (!task) return;
  pending.delete(reply.id);
  clearTimeout(task.timer);
  if (reply.error) task.reject(new Error(reply.error)); else task.resolve(reply.value);
}

/** Only the bundled main frame receives the origin-scoped Android message object. */
export async function native<T = any>(method: string, data: unknown = {}): Promise<T> {
  if (typeof document === 'undefined') {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Permintaan sumber melewati batas waktu.')); }, 90000);
      pending.set(id, { resolve, reject, timer });
      (self as unknown as Worker).postMessage({ type: 'native', id, method, data });
    });
  }
  if (globalThis.AznimeNative) {
    if (!installed) {
      AznimeNative!.onmessage = (event) => {
        try { receiveNative(JSON.parse(event.data)); } catch { /* Ignore malformed replies. */ }
      };
      installed = true;
    }
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Permintaan aplikasi melewati batas waktu.')); }, 90000);
      pending.set(id, { resolve, reject, timer });
      AznimeNative!.postMessage(JSON.stringify({ id, method, data }));
    });
  }
  if (__NATIVE_UI_DEV__ && ['127.0.0.1', 'localhost'].includes(location.hostname)) {
    const response = await globalThis.__aznimeRawFetch('/native-dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, data }) });
    const reply = await response.json();
    if (reply.error) throw new Error(reply.error);
    return reply.value;
  }
  throw new Error('Antarmuka lokal ini harus dibuka dari aplikasi AzNime.');
}
