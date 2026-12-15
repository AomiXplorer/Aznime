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
// Only cache read-only catalogue calls. Never reuse account data or signed media URLs.
const catalog = new Map<string, { until: number; task: Promise<any> }>();
const publicReads = /:(getHome|getOngoing|getAniListCover|getAniListTrailer|getKomikFeed|getWebtoonFeed|getWebtoonCatalog|getHidoriTitleIndex|getMalzArchivePool)$/;
export function callSourceWorker<T = any>(method: string, args: unknown[] = []): Promise<T> {
  if (!publicReads.test(method)) return dispatch<T>(method, args);
  const key = method + JSON.stringify(args);
  const hit = catalog.get(key);
  if (hit && hit.until > Date.now()) return hit.task;
  const task = dispatch<T>(method, args);
  const forget = () => { if (catalog.get(key)?.task === task) catalog.delete(key); };
  catalog.set(key, { until: Date.now() + 90000, task });
  task.then((data:any) => { if (!data || data.offline) forget(); }, forget);
  if (catalog.size > 80) catalog.delete(catalog.keys().next().value!);
  return task;
}
function dispatch<T = any>(method: string, args: unknown[] = []): Promise<T> {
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
