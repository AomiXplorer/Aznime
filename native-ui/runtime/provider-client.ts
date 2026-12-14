import { native } from './native';
import { UpstreamError } from '../../lib/scraper/utils';
let worker: Worker;
let nextId = 0;
const tasks = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
function sourceWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('/providers-worker.js', location.origin), { type: 'module' });
  worker.onmessage = async ({ data }) => {
    if (data.type === 'native') {
      try { worker.postMessage({ type: 'native-reply', id: data.id, value: await native(data.method, data.data) }); }
      catch (error) { worker.postMessage({ type: 'native-reply', id: data.id, error: error instanceof Error ? error.message : 'Permintaan gagal.' }); }
      return;
    }
    const task = tasks.get(data.id);
    if (!task) return;
    tasks.delete(data.id);
    if (data.error) task.reject(new UpstreamError(data.error.message, { status: data.error.status }));
    else task.resolve(data.value);
  };
  worker.onerror = () => {
    for (const task of tasks.values()) task.reject(new Error('Proses sumber tidak tersedia. Muat ulang halaman.'));
    tasks.clear();
  };
  return worker;
}
export function callSourceWorker<T = any>(method: string, args: unknown[] = []): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    tasks.set(id, { resolve, reject });
    sourceWorker().postMessage({ id, method, args });
  });
}
export async function publicApi(url: URL, init: RequestInit) {
  const result = await callSourceWorker('api', [url.pathname + url.search, init.method || 'GET', typeof init.body === 'string' ? init.body : null]);
  return new Response(result.body, { status: result.status, headers: result.headers });
}
