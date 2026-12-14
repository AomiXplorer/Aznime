// Local verification harness only. Production APKs contain neither this server nor a test account.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EnvHttpProxyAgent, setGlobalDispatcher} from 'undici';
setGlobalDispatcher(new EnvHttpProxyAgent());
const directory=process.env.AZNIME_UI_DIRECTORY || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../android/app/src/main/assets/site');
const prefs={adult:false,saveHistory:true,reduceMotion:false};
const token='local-render-verification';
function target(value){const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw Error('HTTPS only');return url;}
async function upstream(url,init={}){return fetch(target(url), {...init,signal:AbortSignal.timeout(60000)});}
function json(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));}
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/native-dev'){
   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw Error('Too large');}
   const {method,data}=JSON.parse(raw);
   if(method==='ready')return json(res,{value:true});
   if(method==='bootstrap')return json(res,{value:{preferences:prefs}});
   if(method==='transport')return json(res,{value:token});
   if(method==='preferences.get')return json(res,{value:prefs});
   if(method==='preferences.set'){Object.assign(prefs,data);return json(res,{value:true});}
   if(method==='account'){
    if(data.method!=='GET'||data.path!=='/api/auth/me')throw Error('No authenticated account is provided by this harness.');
    const r=await upstream('https://aznime.com/api/mobile/v1/me');return json(res,{value:{status:r.status,body:await r.text()}});
   }
   if(method==='publicPost'){
    const r=await upstream(data.url,{method:'POST',headers:data.headers,body:data.body});return json(res,{value:{status:r.status,body:await r.text(),headers:Object.fromEntries(r.headers)}});
   }
   throw Error('Native-only operation unavailable in desktop verification.');
  }
  if(url.pathname==='/native/source'){
   if(req.headers['x-aznime-transport']!==token)return json(res,{error:'Forbidden'},403);
   const headers=JSON.parse(decodeURIComponent(req.headers['x-aznime-headers']||'%7B%7D'));
   const r=await upstream(url.searchParams.get('u'),{method:url.searchParams.get('method')||'GET',headers,redirect:url.searchParams.get('redirect')||'follow'});
   res.writeHead(200,{'Content-Type':'text/plain','X-Aznime-Status':String(r.status),'X-Aznime-Url':r.url,'X-Aznime-Content-Type':r.headers.get('content-type')||'',...(r.headers.has('location')?{'Location':r.headers.get('location')}:{})});res.end(Buffer.from(await r.arrayBuffer()));return;
  }
  if(['/api/img','/api/video','/api/manhwa-page'].includes(url.pathname)){
   const u=url.searchParams.get('u')||url.searchParams.get('url');if(!u)return json(res,{error:'No source'},404);
   const r=await upstream(u, target(u).hostname==="webtoon-phinf.pstatic.net" ? {headers:{Referer:"https://m.webtoons.com/"}} : {});res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')||'application/octet-stream'});res.end(Buffer.from(await r.arrayBuffer()));return;
  }
  const file=decodeURIComponent(url.pathname).slice(1)||'index.html';if(file.includes('..'))throw Error('Invalid path');
  const content=await fs.readFile(path.join(directory,file)).catch(()=>fs.readFile(path.join(directory,'public',file)));
  const type={js:'application/javascript',css:'text/css',html:'text/html',woff2:'font/woff2',png:'image/png',gif:'image/gif',webp:'image/webp',jpg:'image/jpeg',svg:'image/svg+xml'}[file.split('.').pop()]||'application/octet-stream';
  res.writeHead(200,{'Content-Type':type});res.end(content);
 }catch(error){json(res,{error:error.message},502);}
});
server.listen(4318,'127.0.0.1',()=>console.log('Local UI verification server listening on 4318'));
