/** Nimegami public-page client. Node.js 20+, no npm dependencies. */
import { pathToFileURL } from 'node:url';

const ORIGIN='https://nimegami.id';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const absent=value=>value===undefined||value===null||value==='$undefined'?null:value;
const decode=value=>String(value??'').replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp|hellip|rsquo|lsquo|ndash|mdash);/gi,(whole,key)=>{
  if(key[0]==='#'){const hex=/^#x/i.test(key),cp=parseInt(key.slice(hex?2:1),hex?16:10);return cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):whole;}
  return {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',hellip:'…',rsquo:'’',lsquo:'‘',ndash:'–',mdash:'—'}[key.toLowerCase()]??whole;
});
const clean=value=>decode(value).replace(/\s+/g,' ').trim();
function urlOf(value,base=ORIGIN){if(!value||typeof value!=='string'||value.startsWith('$'))return null;try{const u=new URL(value,base);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}}
function tree(html){
  // Reassemble static React stream fragments without evaluating page JavaScript.
  const moves=[];
  for(const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi))for(const m of script[1].matchAll(/\$(RS|RC)\("([BSP]:[\da-z]+)","([BSP]:[\da-z]+)"\)/gi))moves.push(m.slice(1));
  const safe=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  const root={tag:'#root',attrs:{},children:[]},stack=[root],ids=new Map(),parents=new WeakMap();
  const voids=new Set(['img','input','meta','link','br','hr','source','area','base','embed','param','track','wbr','col']);
  for(const token of safe.match(/<\/?[a-zA-Z][\w:-]*\b(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g)??[]){
    if(!token.startsWith('<')){stack.at(-1).children.push(token);continue;}
    const tag=token.match(/^<\/?([\w:-]+)/)?.[1].toLowerCase();
    if(token.startsWith('</')){for(let i=stack.length-1;i>0;i--)if(stack[i].tag===tag){stack.length=i;break;}continue;}
    const attrs={},tail=token.slice(token.indexOf(tag)+tag.length,-1);
    for(const m of tail.matchAll(/([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))attrs[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]??'');
    const node={tag,attrs,children:[]};parents.set(node,stack.at(-1));if(attrs.id)ids.set(attrs.id,node);stack.at(-1).children.push(node);if(!voids.has(tag)&&!token.endsWith('/>'))stack.push(node);
  }
  for(const [kind,a,b] of moves){
    const source=ids.get(kind==='RS'?a:b),target=ids.get(kind==='RS'?b:a),parent=target&&parents.get(target);
    if(!source||!parent)continue;
    const index=parent.children.indexOf(target);if(index<0)continue;
    const children=source.children.splice(0);parent.children.splice(index,1,...children);
    for(const child of children)if(typeof child!=='string')parents.set(child,parent);
    const oldParent=parents.get(source),oldIndex=oldParent?.children.indexOf(source);if(oldIndex>=0)oldParent.children.splice(oldIndex,1);
  }
  return root;
}
function all(node,predicate){const output=[];const visit=n=>{if(!n||typeof n==='string')return;if(predicate(n))output.push(n);n.children.forEach(visit);};visit(node);return output;}
const first=(node,predicate)=>all(node,predicate)[0];
const cls=(node,name)=>(node.attrs.class??'').split(/\s+/).includes(name);
const ofClass=(node,name)=>first(node,n=>cls(n,name));
const rawText=node=>!node?'':typeof node==='string'?node:node.children.map(rawText).join(' ');
const text=node=>clean(rawText(node));
const numeric=value=>{const m=String(value??'').match(/\d+(?:[.,]\d+)?/);return m?Number(m[0].replace(',','.')):null;};
function image(node,base){const img=first(node,n=>n.tag==='img');return urlOf(img?.attrs['data-src']||img?.attrs.src,base);}
function originalImage(value){if(!value)return null;const u=new URL(value);return u.pathname.startsWith('/_next/image')?urlOf(u.searchParams.get('url'),u.origin):value;}
const unique=(items,key)=>[...new Map(items.map(item=>[key(item),item])).values()];

function jsonAt(source,start){let depth=0,quoted=false,escaped=false;for(let i=start;i<source.length;i++){const c=source[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;}else if(c==='"')quoted=true;else if(c==='['||c==='{')depth++;else if(c===']'||c==='}'){if(--depth===0)return {value:JSON.parse(source.slice(start,i+1)),end:i+1};}}throw new Error('Incomplete Flight chunk');}
export function readFlight(html){
  const parts=[],marker='self.__next_f.push(';
  for(const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)){
    const source=m[1];let pos=0;
    while((pos=source.indexOf(marker,pos))>=0){const start=pos+marker.length;pos=start;try{const chunk=jsonAt(source,start);pos=chunk.end;if(chunk.value[0]===1&&typeof chunk.value[1]==='string')parts.push(chunk.value[1]);}catch{break;}}
  }
  const records=[];
  for(const row of parts.join('').split('\n')){const m=row.match(/^[a-f\d]+:(.*)$/i);if(!m)continue;try{const v=JSON.parse(m[1]);if(v&&typeof v==='object')records.push(v);}catch{}}
  return records;
}
function walk(value,fn,depth=0){if(!value||typeof value!=='object'||depth>45)return;if(!Array.isArray(value))fn(value);for(const item of Object.values(value))walk(item,fn,depth+1);}

/** Observed robots rules. Requests to blocked paths are refused before network access. */
export function accessPolicy(value){
  const u=new URL(value,ORIGIN),p=decodeURIComponent(u.pathname);
  if(u.origin!==ORIGIN)return {allowed:false,reason:'External URLs are returned as data only.'};
  if([...u.searchParams.keys()].some(k=>k==='q'||k==='s'))return {allowed:false,reason:'Site search query crawling is disallowed by robots.txt.'};
  if(/^\/(?:admin|api|login|akun|bookmark|history|demo|media)(?:\/|$)/i.test(p)||/\/(?:download|streaming|karakter)(?:\/|$)/i.test(p))return {allowed:false,reason:'This route is disallowed by the observed robots.txt.'};
  return {allowed:true,reason:null};
}

function pagination(root,base){
  const nav=ofClass(root,'pagination');
  const next=first(nav,n=>n.tag==='a'&&/berikutnya|next/i.test(n.attrs['aria-label']??''));
  const prev=first(nav,n=>n.tag==='a'&&/sebelumnya|prev/i.test(n.attrs['aria-label']??''));
  const pages=all(nav,n=>n.tag==='a'&&/^\d+$/.test(text(n))).map(n=>Number(text(n)));
  const active=first(nav,n=>n.attrs['aria-current']==='page');
  return {page:active?Number(text(active)):null,lastPage:pages.length?Math.max(...pages):null,nextUrl:urlOf(next?.attrs.href,base),previousUrl:urlOf(prev?.attrs.href,base)};
}
function card(node,base){
  const a=ofClass(node,'card-title')??first(node,n=>n.tag==='a'&&n.attrs.href),thumbnail=image(node,base);
  const time=first(node,n=>n.tag==='time');
  const meta=text(ofClass(node,'card-meta'));
  return {title:text(a),url:urlOf(a?.attrs.href,base),thumbnail,originalThumbnail:originalImage(thumbnail),
    format:text(ofClass(node,'format-badge'))||null,rating:numeric(text(ofClass(node,'score-badge'))),
    status:text(ofClass(node,'ongoing-badge'))||null,lastEpisode:text(first(ofClass(node,'card-last-episode'),n=>n.tag==='strong'))||null,
    year:meta.match(/\b(?:19|20)\d{2}\b/)?.[0]??null,meta:meta||null,updatedAt:time?.attrs.datetime??null};
}
export function parseListing(html,base){const root=tree(html);const items=unique(all(root,n=>n.tag==='article'&&cls(n,'anime-card')).map(n=>card(n,base)).filter(a=>a.title&&a.url),a=>a.url);return {source:base,items,pagination:pagination(root,base)};}
export function parseGenres(html,base){const root=tree(html);return unique(all(root,n=>n.tag==='a'&&cls(n,'genre-tile')).map(n=>({name:text(first(n,x=>x.tag==='h2')),url:urlOf(n.attrs.href,base),slug:new URL(n.attrs.href,base).pathname.split('/').filter(Boolean).at(-1),count:Number(text(first(n,x=>x.tag==='p')).replace(/[^\d]/g,''))})),g=>g.slug);}
export function parseHome(html,base){
  const root=tree(html),listing=parseListing(html,base);
  const popular=all(root,n=>n.tag==='a'&&cls(n,'ranking-item')).map((a,index)=>({rank:index+1,title:text(ofClass(a,'ranking-title'))||text(first(a,n=>n.tag==='strong')),url:urlOf(a.attrs.href,base),thumbnail:image(a,base),rating:numeric(text(ofClass(a,'ranking-score')))}));
  const heroes=[];
  for(const record of readFlight(html))walk(record,a=>{if(a.slug&&a.title&&a.poster&&a.synopsis&&a.isAdult!==true)heroes.push({title:a.title,slug:a.slug,url:urlOf(`/${a.slug}/`,base),thumbnail:urlOf(a.poster,base),banner:urlOf(a.banner,base),format:a.format,year:a.year,synopsis:a.synopsis,scoreRaw:absent(a.score),scoreSource:absent(a.scoreSource)});});
  return {...listing,hero:unique(heroes,a=>a.url),popular};
}
function sourceLink(link,base){
  const url=urlOf(absent(link.url),base),playUrl=urlOf(absent(link.playUrl),base);
  return {id:absent(link.id),provider:absent(link.provider)||absent(link.label),quality:absent(link.quality),kind:absent(link.kind),
    episode:absent(link.episode),episodeType:absent(link.episodeType)||'episode',mode:absent(link.mode),url,playUrl,
    filename:absent(link.filename),label:absent(link.label),host:absent(link.host),noteTitle:absent(link.noteTitle),sourceGroup:absent(link.sourceGroup),
    streamOrigin:absent(link.streamOrigin),streamExpiresAt:absent(link.streamExpiresAt),streamOnly:absent(link.streamOnly),sourcePrimary:absent(link.sourcePrimary),
    batchGroupId:absent(link.batchGroupId),batchGroup:absent(link.batchGroupName),batchPart:absent(link.batchPart),batchStart:absent(link.batchStart),batchEnd:absent(link.batchEnd),
    routeFetchAllowed:url?accessPolicy(url).allowed:false,playRouteFetchAllowed:playUrl?accessPolicy(playUrl).allowed:false,
    destinationChecked:false};
}
export function parseAnimeDetail(html,base){
  const root=tree(html),page=ofClass(root,'post-page')??root;
  const title=text(first(page,n=>n.tag==='h1'));
  if(!title)throw new Error('Anime title not found. The page may be blocked or changed.');
  const metadata={};
  for(const dl of all(page,n=>n.tag==='dl'))for(const group of dl.children){if(typeof group==='string')continue;const dt=first(group,n=>n.tag==='dt'),dd=first(group,n=>n.tag==='dd');if(dt&&dd&&!metadata[text(dt)])metadata[text(dt)]=text(dd);}
  const genres=all(ofClass(page,'post-genres'),n=>n.tag==='a').map(a=>({name:text(a),url:urlOf(a.attrs.href,base)}));
  if(genres.some(g=>/^(?:hentai|erotica|lolicon|shotacon)$/i.test(g.name)))throw new Error('This client is intended for non-explicit anime.');
  const thumbnail=image(ofClass(page,'detail-poster'),base),sources=[],info=[];
  for(const record of readFlight(html))walk(record,obj=>{
    if(Array.isArray(obj.links))for(const link of obj.links)if(link&&typeof link==='object'&&(link.url||link.playUrl))sources.push(sourceLink(link,base));
    if(Array.isArray(obj.episodeInfo))for(const ep of obj.episodeInfo)if(ep&&typeof ep==='object')info.push({number:ep.number,type:absent(ep.type)||'episode',title:ep.title??null});
  });
  const links=unique(sources,s=>`${s.kind}|${s.id}|${s.url}|${s.playUrl}`);
  const episodes=new Map();
  for(const ep of info)episodes.set(`${ep.type}:${ep.number}`,{...ep,sources:[]});
  for(const link of links.filter(l=>l.kind==='episode'&&l.episode!==null)){
    const key=`${link.episodeType}:${link.episode}`;
    if(!episodes.has(key))episodes.set(key,{number:link.episode,type:link.episodeType,title:`Episode ${link.episode}`,sources:[]});
    episodes.get(key).sources.push(link);
  }
  const iframeSources=[];
  for(const link of links){
    if(link.mode==='embed'&&link.playUrl&&new URL(link.playUrl).origin!==ORIGIN)iframeSources.push({provider:link.provider,quality:link.quality,episode:link.episode,episodeType:link.episodeType,iframeUrl:link.playUrl,source:'public-detail-flight',playbackVerified:false});
  }
  const trailerUrls=[];
  for(const f of all(page,n=>n.tag==='iframe'&&n.attrs.src)){
    const url=urlOf(f.attrs.src,base);if(!url)continue;
    if(/youtube|youtu\.be|vimeo/.test(new URL(url).hostname))trailerUrls.push(url);
    else iframeSources.push({provider:new URL(url).hostname,iframeUrl:url,source:'public-detail-iframe',playbackVerified:false});
  }
  const restrictedPageLinks=unique(all(page,n=>n.tag==='a'&&n.attrs.href).map(a=>({label:text(a),url:urlOf(a.attrs.href,base)})).filter(a=>a.url&&new URL(a.url).origin===ORIGIN&&/\/(?:download|streaming)\//.test(new URL(a.url).pathname)),a=>a.url);
  return {source:base,title,englishTitle:text(ofClass(page,'english-title'))||null,
    thumbnail,originalThumbnail:originalImage(thumbnail),banner:image(ofClass(root,'post-backdrop'),base),
    synopsis:text(first(ofClass(page,'synopsis-block'),n=>n.tag==='p'))||null,
    rating:numeric(text(ofClass(page,'detail-score'))),userRatingText:text(ofClass(page,'anime-rating-number'))||null,
    metadata,genres,episodes:[...episodes.values()].sort((a,b)=>Number(a.number)-Number(b.number)),
    downloads:links,batches:links.filter(l=>l.kind==='batch'),
    iframeSources:unique(iframeSources,s=>`${s.iframeUrl}|${s.episode}|${s.quality}`),trailerUrls:unique(trailerUrls,x=>x),
    restrictedPageLinks,playbackVerified:false};
}

export function searchLocal(items,query){if(!Array.isArray(items))throw new TypeError('Pass an array of already extracted anime items.');const q=String(query).trim().toLocaleLowerCase();return items.filter(a=>[a.title,a.englishTitle,a.url].filter(Boolean).join(' ').toLocaleLowerCase().includes(q));}
const pageCheck=page=>{if(!Number.isSafeInteger(page)||page<1)throw new Error('page must be a positive integer.');};
const sorts=new Set(['popular','updated','newest','rating','title']);
export class NimegamiClient {
  constructor({fetchImpl=globalThis.fetch,delayMs=1200,timeoutMs=25000,cacheTtlMs=60000}={}){this.fetchImpl=fetchImpl;this.delayMs=Math.max(0,delayMs);this.timeoutMs=timeoutMs;this.cacheTtlMs=cacheTtlMs;this.queue=Promise.resolve();this.last=0;this.cache=new Map();}
  page(path){
    const url=new URL(path,ORIGIN),policy=accessPolicy(url);if(!policy.allowed)return Promise.reject(new Error(policy.reason));
    const key=url.href,cached=this.cache.get(key);if(cached&&cached.expires>Date.now())return cached.promise;
    const task=this.queue.then(async()=>{
      const pause=this.delayMs-(Date.now()-this.last);if(pause>0)await sleep(pause);this.last=Date.now();
      let target=url;
      for(let redirect=0;redirect<4;redirect++){
        const allowed=accessPolicy(target);if(!allowed.allowed)throw new Error(allowed.reason);
        const res=await this.fetchImpl(target,{headers:{Accept:'text/html,application/xml;q=0.9,text/plain;q=0.8'},signal:AbortSignal.timeout(this.timeoutMs),redirect:'manual'});
        if([301,302,303,307,308].includes(res.status)){const location=res.headers.get('location');if(!location)throw new Error('Redirect missing location');target=new URL(location,target);continue;}
        if(!res.ok)throw new Error(`Nimegami HTTP ${res.status}: ${target.pathname}`);
        const html=await res.text();if(html.length>10000000)throw new Error('Response exceeds the 10 MB text limit.');
        return {html,url:target.href};
      }
      throw new Error('Too many redirects.');
    });this.queue=task.catch(()=>{});
    if(this.cacheTtlMs>0){if(this.cache.size>=20)this.cache.delete(this.cache.keys().next().value);this.cache.set(key,{promise:task,expires:Date.now()+this.cacheTtlMs});task.catch(()=>this.cache.delete(key));}
    return task;
  }
  async robots(){const {html}=await this.page('/robots.txt');return html;}
  async home(){const {html,url}=await this.page('/');return parseHome(html,url);}
  async catalog({page=1,sort='updated'}={}){pageCheck(page);if(!sorts.has(sort))throw new Error('Unsupported sort');const params=new URLSearchParams({sort});if(page>1)params.set('page',page);const {html,url}=await this.page(`/anime/?${params}`);const result=parseListing(html,url);if(!result.items.length)throw new Error('No catalog cards found.');return {...result,page,sort};}
  async latest(options={}){return this.catalog({...options,sort:'updated'});}
  async topAnime(options={}){return {...await this.catalog({...options,sort:'rating'}),rankingSource:'public-catalog-rating-sort'};}
  async popular(options={}){return this.catalog({...options,sort:'popular'});}
  async movies({page=1}={}){pageCheck(page);const {html,url}=await this.page(page===1?'/movie/':`/movie/?${new URLSearchParams({page})}`);return {...parseListing(html,url),page};}
  async genres(){const {html,url}=await this.page('/genre/');return parseGenres(html,url);}
  async genre(slug,{page=1,sort}={}){pageCheck(page);if(!/^[a-z\d-]+$/i.test(slug))throw new Error('Use a genre slug.');if(/^(hentai|erotica|lolicon|shotacon)$/i.test(slug))throw new Error('Explicit categories are outside this client.');if(sort&&!sorts.has(sort))throw new Error('Unsupported sort');const path=`/category/${slug}/${page>1?`page/${page}/`:''}${sort?`?sort=${encodeURIComponent(sort)}`:''}`;const {html,url}=await this.page(path);return {...parseListing(html,url),genre:slug,page};}
  async anime(slugOrUrl){let path=String(slugOrUrl);if(!path.includes('/'))path=`/${encodeURIComponent(path)}/`;const {html,url}=await this.page(path);return parseAnimeDetail(html,url);}
  async episodes(slugOrUrl){return (await this.anime(slugOrUrl)).episodes;}
  async batch(slugOrUrl){const detail=await this.anime(slugOrUrl);return {source:detail.source,title:detail.title,items:detail.batches,destinationsChecked:false};}
  async downloads(slugOrUrl,{episode,quality,provider}={}){const detail=await this.anime(slugOrUrl);return {source:detail.source,title:detail.title,items:detail.downloads.filter(s=>(episode===undefined||String(s.episode)===String(episode))&&(!quality||s.quality===quality)&&(!provider||s.provider===provider)),destinationsChecked:false};}
  async player(slugOrUrl,{episode,quality,provider}={}){const detail=await this.anime(slugOrUrl);const sources=detail.iframeSources.filter(s=>(episode===undefined||String(s.episode)===String(episode))&&(!quality||s.quality===quality)&&(!provider||s.provider===provider));return {source:detail.source,title:detail.title,episode:episode??null,sources,status:sources.length?'public-embed-urls-found':'no-matching-public-embed',playbackVerified:false,scope:'Embed URLs already present in public detail data. No streaming/download route is requested.'};}
  search(query,{items}={}){if(!Array.isArray(items))throw new Error('Site query crawling is disallowed. Pass {items: catalog.items} for local search.');return {query,scope:'provided-items-only',items:searchLocal(items,query)};}
  async communityRankingPage(){const {html,url}=await this.page('/anime-terbaik/');const listing=parseListing(html,url);return {...listing,status:listing.items.length?'extracted':'requires-browser-rendering',note:'This ranking page renders dynamically. topAnime() uses the separate, public catalog rating sort.'};}
  async sitemap({offset=0,limit=100}={}){if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1)throw new Error('Invalid sitemap window');const {html,url}=await this.page('/sitemap.xml');const rows=[...html.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m=>({url:decode(m[1].match(/<loc>([\s\S]*?)<\/loc>/)?.[1]??''),lastModified:m[1].match(/<lastmod>([\s\S]*?)<\/lastmod>/)?.[1]??null}));return {source:url,total:rows.length,offset,items:rows.slice(offset,offset+limit).map(r=>({...r,allowed:accessPolicy(r.url).allowed}))};}
  async *iterateCatalog({maxPages=1,sort='updated'}={}){pageCheck(maxPages);for(let page=1;page<=maxPages;page++){const result=await this.catalog({page,sort});yield result;if(!result.pagination.nextUrl)break;}}
}

async function main([command,value,extra]){
  const client=new NimegamiClient();
  switch(command){
    case 'home':return client.home();
    case 'catalog':return client.catalog({page:Number(value||1),sort:extra||'updated'});
    case 'latest':return client.latest({page:Number(value||1)});
    case 'top':return client.topAnime({page:Number(value||1)});
    case 'popular':return client.popular({page:Number(value||1)});
    case 'movies':return client.movies({page:Number(value||1)});
    case 'genres':return client.genres();
    case 'genre':if(!value)throw new Error('Provide a genre slug');return client.genre(value,{page:Number(extra||1)});
    case 'anime':case 'episodes':case 'batch':case 'downloads':case 'player':if(!value)throw new Error('Provide an anime slug or detail URL');return client[command](value,command==='player'&&extra?{episode:extra}:{});
    case 'ranking-page':return client.communityRankingPage();
    case 'sitemap':return client.sitemap({offset:Number(value||0),limit:Number(extra||100)});
    case 'search-local':{if(!value||extra===undefined)throw new Error('Provide a JSON index file and query');const fs=await import('node:fs/promises');const data=JSON.parse(await fs.readFile(value,'utf8'));return client.search(extra,{items:Array.isArray(data)?data:data.items});}
    case 'index':{const maxPages=Number(value||1),items=[],pages=[];for await(const page of client.iterateCatalog({maxPages,sort:extra||'title'})){pages.push(page.page);items.push(...page.items);}return {source:ORIGIN,scope:'crawled-catalog-pages',pages,items:unique(items,a=>a.url)};}
    default:throw new Error('Usage: node nimegami-client.mjs <home|catalog|latest|top|popular|movies|genres|genre|anime|episodes|batch|downloads|player|ranking-page|sitemap|search-local|index> [page/slug/file] [sort/page/episode/query]');
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){main(process.argv.slice(2)).then(data=>console.log(JSON.stringify(data,null,2))).catch(error=>{console.error(error.message);process.exitCode=1;});}
