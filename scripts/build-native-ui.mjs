import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.join(root, 'native-ui');
const generated = path.join(native, 'generated');
const destination = process.argv.indexOf('--out');
const out = destination >= 0 ? path.resolve(root, process.argv[destination + 1]) : path.join(root, 'android/app/src/main/assets/site');
const dev = process.argv.includes('--dev');
const read = (p) => fs.readFile(p, 'utf8');
async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory() ? walk(path.join(directory, entry.name)) : path.join(directory, entry.name)))).flat();
}
await fs.mkdir(generated, { recursive: true });
const historySource = await read(path.join(root, 'lib/auth/history.ts'));
await fs.writeFile(path.join(generated, 'history-policy.ts'), '// Generated public history policy only.\n' + historySource.slice(historySource.indexOf('export const HISTORY_LIMIT'), historySource.indexOf('function historyKey')));

await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });

const pageFiles = (await walk(path.join(root, 'app'))).filter((p) => p.endsWith('/page.tsx') && !p.includes('/api/') && !p.includes('/admin/') && !p.includes('/auth/') && !p.includes('/maintenance/'));
const pages = pageFiles.map((p) => {
  const route = path.relative(path.join(root, 'app'), path.dirname(p)).replaceAll(path.sep, '/');
  const keys = [];
  const pattern = '/' + route.split('/').filter(Boolean).map((segment) => {
    if (segment.startsWith('[...')) { keys.push(segment.slice(1, -1)); return '(.+)'; }
    if (segment.startsWith('[')) { keys.push(segment.slice(1, -1)); return '([^/]+)'; }
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { route, keys, pattern: '^' + pattern + '/?$', file: p };
}).sort((a, b) => a.keys.length - b.keys.length || b.route.length - a.route.length);
const layouts = (await walk(path.join(root, 'app'))).filter((p) => p.endsWith('/layout.tsx') && p !== path.join(root, 'app/layout.tsx') && !p.includes('/api/') && !p.includes('/admin/'));
const importPath = (p) => './' + path.relative(generated, p).replaceAll(path.sep, '/');
await fs.writeFile(path.join(generated, 'pages.ts'), `// Generated from the website route files.\nexport const routes: {pattern:string;keys:string[];load:()=>Promise<any>}[] = [\n${pages.map((p) => `{pattern:${JSON.stringify(p.pattern)},keys:${JSON.stringify(p.keys)},load:()=>import(${JSON.stringify(importPath(p.file))})}`).join(',\n')}\n];\nexport const layouts=[${layouts.map((p) => `{path:${JSON.stringify('/' + path.relative(path.join(root, 'app'), path.dirname(p)))},load:()=>import(${JSON.stringify(importPath(p))})}`).join(',')}];\n`);

const providerFiles = [
  ...(await walk(path.join(root, 'lib/scraper'))).filter((p) => p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('/types.ts') && !p.endsWith('/index.ts')),
  ...['anilist', 'nimegami', 'malz', 'sources', 'comics', 'film', 'nekopoi', 'mangasusuku'].map((name) => path.join(root, `lib/${name}.ts`)),
];
function asyncExports(source, file) {
  const tree = parse(source, { sourceType: 'module', plugins: ['typescript', ...(file.endsWith('.tsx') ? ['jsx'] : [])] });
  const functions = [];
  for (const statement of tree.program.body) {
    if (statement.type !== 'ExportNamedDeclaration' || !statement.declaration) continue;
    const node = statement.declaration;
    if (node.type === 'FunctionDeclaration' && node.id && node.body && (node.async || source.slice(node.body.start,node.body.end).includes('async ') || source.slice(node.returnType?.start, node.returnType?.end).includes('Promise<'))) {
      functions.push({ name: node.id.name, start: node.body.start, end: node.body.end, kind: 'function' });
    }
    if (node.type === 'VariableDeclaration') for (const item of node.declarations) {
      if (item.init && /\basync\b/.test(source.slice(item.init.start, item.init.end))) functions.push({ name: item.id.name, start: item.init.start, end: item.init.end, kind: 'value' });
    }
  }
  return functions;
}
const exportsByFile = new Map();
for (const p of providerFiles) exportsByFile.set(p, asyncExports(await read(p), p));
const routeApis = ['/anime', '/search', '/filters', '/malz/episodes', '/malz/minimum', '/nekopoi/search'];
const workerSource = `
import {installPublicFetch} from '../runtime/public-fetch';
import {receiveNative} from '../runtime/native';
import {NextRequest} from '../runtime/next-server';
${providerFiles.map((p, i) => `import * as module${i} from ${JSON.stringify(importPath(p))};`).join('\n')}
${routeApis.map((route, i) => `import {GET as api${i}} from ${JSON.stringify(importPath(path.join(root, 'app/api', route.slice(1), 'route.ts')))};`).join('\n')}
const methods = {${providerFiles.flatMap((p, i) => exportsByFile.get(p).map((f) => `${JSON.stringify(path.relative(root, p).replaceAll(path.sep, '/') + ':' + f.name)}:module${i}.${f.name}`)).join(',')}};
const apis={${routeApis.map((route, i) => `${JSON.stringify('/api' + route)}:api${i}`).join(',')}};
async function api(path,method='GET',body=null){const url=new URL(path,'https://aznime.com');const handler=apis[url.pathname];if(!handler||method!=='GET')return new Response(JSON.stringify({error:'API tidak didukung.'}),{status:404});return handler(new NextRequest(url,{method,body}));}
installPublicFetch(api);
self.onmessage=async({data})=>{if(data.type==='native-reply'){receiveNative(data);return;}try{let value;if(data.method==='api'){const r=await api(...data.args);value={status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()};}else{const fn=methods[data.method];if(!fn)throw new Error('Operasi sumber tidak dikenal.');value=await fn(...data.args);}self.postMessage({id:data.id,value});}catch(error){self.postMessage({id:data.id,error:{message:error.message||'Sumber tidak tersedia.',status:error.status||502}});}};
`;
await fs.writeFile(path.join(generated, 'worker.ts'), workerSource);

const aliases = new Map([
  ['next/link', 'router.tsx'], ['next/navigation', 'router.tsx'], ['next/dynamic', 'dynamic.tsx'], ['next/server', 'next-server.ts'],
]);
const fileAliases = new Map([
  ['components/auth/AuthProvider.tsx', 'auth.tsx'],  ['lib/auth/session.ts', 'server-session.ts'],
  ['lib/auth/redis.ts', 'public-cache.ts'], ['lib/auth/rate-limit.ts', 'public-rate.ts'], ['lib/api-guard.ts', 'public-rate.ts'],
  ['lib/auth/http.ts', 'public-http.ts'], ['lib/preferences-server.ts', 'preferences-server.ts'],
  ['lib/media-tail.ts', 'media-tail.ts'],
]);
async function resolveFile(base) {
  for (const suffix of ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx']) {
    try { const p = base + suffix; if ((await fs.stat(p)).isFile()) return p; } catch {}
  }
  return null;
}
function plugin(worker) {
  return { name: 'aznime-local-platform', setup(bundler) {
    bundler.onResolve({ filter: /.*/ }, async (args) => {
      if (aliases.has(args.path)) return { path: path.join(native, 'runtime', aliases.get(args.path)) };
      let target = args.path.startsWith('@/') ? path.join(root, args.path.slice(2)) : args.path.startsWith('.') ? path.resolve(args.resolveDir, args.path) : path.isAbsolute(args.path) ? args.path : null;
      if (!target) return null;
      target = await resolveFile(target); if (!target) return null;
      const relative = path.relative(root, target).replaceAll(path.sep, '/');
      const runtimeImporter = args.importer.startsWith(path.join(native, 'runtime'));
      if (relative === 'lib/preferences.ts' && !runtimeImporter) return { path: path.join(native, 'runtime/preferences.ts') };
      if (!worker && relative === 'components/media/RevealImage.tsx' && !runtimeImporter) return { path: path.join(native, 'runtime/image.tsx') };
      if (!worker && relative === 'components/comics/ComicGrid.tsx' && !runtimeImporter) return { path: path.join(native, 'runtime/comic-grid.tsx') };
      if (!worker && relative === 'components/NekopoiGrid.tsx' && !runtimeImporter) return { path: path.join(native, 'runtime/episode-grid.tsx') };
      if (!worker && relative === 'components/VideoPlayer.tsx' && !runtimeImporter) return { path: path.join(native, 'runtime/video.tsx') };
      if (relative === 'lib/auth/history.ts') return { path: path.join(generated, 'history-policy.ts') };
      if (fileAliases.has(relative)) return { path: path.join(native, 'runtime', fileAliases.get(relative)) };
      if (/^lib\/(?:db|mobile)\//.test(relative) || /^lib\/auth\//.test(relative) && relative !== 'lib/auth/episode-policy.ts') throw new Error(`Trusted-server module cannot enter the APK: ${relative}`);
      return { path: target };
    });
    bundler.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async ({ path: file }) => {
      if (file.includes('/node_modules/')) return null;
      let source = await read(file);
      if (file.endsWith('/lib/scrapers/nimegami.mjs')) source = source.replace("import { pathToFileURL } from 'node:url';", '').replace(/async function main\(\[command,value,extra\]\)\{[\s\S]*$/, '');
      if (file.endsWith('/lib/nimegami.ts')) {
        source = source.replace("import { EnvHttpProxyAgent } from 'undici';", '').replace(/let berkasDriveAgent:[\s\S]*?\n}\n/, '').replace(/\.\.\.\(berkasDrive \? \{ dispatcher: berkasDriveDispatcher\(\) \} : \{\}\),/, '');
      }
      if (!worker && file.endsWith('/components/VideoPlayer.tsx')) source = source.replaceAll('window.location.href', "('https://aznime.com'+(window.location.hash.slice(1)||'/'))");
      if (file.endsWith('/lib/anilist.ts')) source = source.replace("import { createHash } from 'node:crypto';", '').replace("createHash('sha1').update(cacheKey).digest('hex')", 'encodeURIComponent(cacheKey)');
      if (!worker && exportsByFile.has(file)) {
        const functions = asyncExports(source, file);
        for (const fn of [...functions].sort((a, b) => b.start - a.start)) {
          const method = path.relative(root, file).replaceAll(path.sep, '/') + ':' + fn.name;
          const replacement = fn.kind === 'function' ? `{ return __callSourceWorker(${JSON.stringify(method)}, Array.from(arguments)); }` : `(...args:any[])=>__callSourceWorker(${JSON.stringify(method)},args)`;
          source = source.slice(0, fn.start) + replacement + source.slice(fn.end);
        }
        if (functions.length) source = `import {callSourceWorker as __callSourceWorker} from ${JSON.stringify(path.join(native, 'runtime/provider-client.ts'))};\n` + source;
      }
      /* Server components are pre-rendered by calling them directly, so they must
         never be components that use hooks. Two conditions decide that: the file
         sits under app/ or components/ (tested relative to the repository root,
         never against the absolute checkout path) and it neither declares
         'use client' nor imports a hook. Without the hook check, a component that
         replaces one of these modules at build time would be called as a plain
         function and React would throw "Invalid hook call" (error #321). */
      const relativeToRoot = path.relative(root, file).replaceAll(path.sep, '/');
      const importsHooks = /import\s*(?:type\s*)?\{[^}]*\buse[A-Z]\w*/.test(source) || /\bReact\.use[A-Z]/.test(source);
      if (!worker && /^(?:app|components)\//.test(relativeToRoot) && !importsHooks && !/^\s*['"]use client['"]/m.test(source)) {
        const names = [...source.matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Z]\w*)\s*\(/gm)].map((m) => m[1]);
        if (names.length) source += `\n;[${names.join(',')}].forEach(f=>Object.defineProperty(f,'__aznimeServerComponent',{value:true}));\n`;
      }
      return { contents: source, loader: file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js', resolveDir: path.dirname(file) };
    });
  } };
}
const options = {
  absWorkingDir: root, bundle: true, platform: 'browser', format: 'esm', splitting: true, target: 'chrome111', minify: true,
  sourcemap: false, legalComments: 'none', outdir: out, chunkNames: 'chunks/[name]-[hash]',
  inject: [path.join(native, 'runtime/polyfills.ts')],
  define: { 'process.env.NODE_ENV': '"production"', '__NATIVE_UI_DEV__': String(dev), '__AZNIME_NATIVE__': 'true' },
  tsconfig: path.join(root, 'tsconfig.json'), metafile: true,
};
const app = await build({ ...options, entryPoints: { app: path.join(native, 'main.tsx') }, plugins: [plugin(false)] });
await build({ ...options, entryPoints: { 'providers-worker': path.join(generated, 'worker.ts') }, plugins: [plugin(true)] });
const styles = [];
for (const p of await walk(out)) if (p.endsWith('.css')) styles.push(await read(p));
const css = await postcss([tailwind({ base: root })]).process(await read(path.join(root, 'app/globals.css')), { from: path.join(root, 'app/globals.css') });
const fontDir = path.join(native, 'fonts');
await fs.mkdir(fontDir, { recursive: true });
let fonts = '';
try { fonts = await read(path.join(fontDir, 'fonts.css')); } catch {
  const nextDir = path.join(root, '.next/static');
  for (const p of await walk(nextDir)) if (p.endsWith('.css')) {
    const text = await read(p);
    for (const block of text.match(/@font-face\{[^}]+\}/g) || []) {
      if (!/Figtree|Bricolage/.test(block) || !block.includes('.woff2')) continue;
      const rewritten = block.replace(/url\((?:[^)]*\/)?([^/)]+\.woff2)\)/g, (all, name) => `url(./fonts/${name})`);
      for (const match of block.matchAll(/(?:\/|\()([^/()]+\.woff2)/g)) {
        const name = match[1]; await fs.copyFile(path.join(nextDir, 'media', name), path.join(fontDir, name));
      }
      fonts += rewritten + '\n';
    }
  }
  if (!fonts) throw new Error('Website font files are required. Build the website once to seed the exact same fonts.');
  await fs.writeFile(path.join(fontDir, 'fonts.css'), fonts);
}
await fs.cp(fontDir, path.join(out, 'fonts'), { recursive: true });
await fs.cp(path.join(root, 'public'), path.join(out, 'public'), { recursive: true });
await fs.writeFile(path.join(out, 'site.css'), fonts + '\n:root{--font-figtree:Figtree;--font-bricolage:"Bricolage Grotesque"}body{padding-bottom:56px}html:has(:fullscreen) body{padding-bottom:0}.native-progress{position:fixed;left:0;right:0;top:0;height:2px;z-index:60;background:#e11d48;transform-origin:0 50%;animation:native-progress 1s ease-in-out infinite}@keyframes native-progress{0%{transform:scaleX(.08);opacity:1}60%{transform:scaleX(.75);opacity:1}100%{transform:scaleX(1);opacity:.2}}@media (prefers-reduced-motion: reduce){.native-progress{animation:none;transform:scaleX(.35)}}\n' + css.css + '\n' + styles.join('\n') + '\n@media(max-width: 900px){#main-content section[class*="group/row"]{content-visibility:auto;contain-intrinsic-block-size:auto 265px}header[class*="backdrop-blur"],header [class*="backdrop-blur"]{backdrop-filter:none;background-color:#0c0909}.animate-pulse{animation:none}}');
await fs.writeFile(path.join(out, 'build.json'), JSON.stringify({ development: dev, pages: pages.length }));
await fs.writeFile(path.join(out, 'index.html'), `<!doctype html><html lang="id" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';worker-src 'self' blob:;style-src 'self' 'unsafe-inline';img-src 'self' https: data: blob:;media-src 'self' https: blob:;frame-src https:;connect-src 'self' https:;object-src 'none';base-uri 'none'"><link rel="stylesheet" href="./site.css"><title>Aznime</title></head><body class="flex min-h-screen flex-col bg-canvas text-[#f4f4f5] selection:bg-accent-strong selection:text-white"><div id="app" class="contents"></div><script type="module" src="./app.js"></script></body></html>`);
const js = (await walk(out)).filter((p) => p.endsWith('.js'));
for (const file of js) if (/SUPABASE_SERVICE_ROLE_KEY|UPSTASH_REDIS_REST_TOKEN|GOOGLE_CLIENT_SECRET|FIREBASE_SERVICE_ACCOUNT_JSON|AUTH_SECRET/.test(await read(file))) throw new Error('A server-only identifier entered the UI bundle: ' + path.basename(file));
await fs.writeFile(path.join(generated, 'build-manifest.json'), JSON.stringify({ pages: pages.map((p) => p.route || '/'), inputs: Object.keys(app.metafile.inputs), builtAt: new Date().toISOString() }, null, 2));
console.log(`Bundled ${pages.length} real website pages, shared CSS/fonts and public provider worker. Private credentials are not bundled.`);
