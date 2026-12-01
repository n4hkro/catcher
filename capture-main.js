(()=>{"use strict";if(window.__AVIS_RAW_MAIN__)return;window.__AVIS_RAW_MAIN__=true;const C="__AVIS_RAW_CAPTURE_V1__",MAX=14000,MAX_SHOTS=500,seen=new Set();let enabled=true,shots=0,last="",timer=0,shotLimitReported=false;
function emit(record){if(!enabled)return;try{postMessage({channel:C,kind:"record",record},"*");}catch{}}
function redact(p){return String(p||"").replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,"{uuid}").replace(/\b[0-9]{7,}\b/g,"{number}").replace(/\b[A-Za-z0-9_-]{18,}\b/g,"{opaque-id}");}
function queryType(v){if(v==="")return "empty";if(/^(?:true|false)$/i.test(v))return "boolean";if(/^-?\d+(?:\.\d+)?$/.test(v))return "number";if(/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(v))return "uuid";if(/^\d{4}-\d{2}-\d{2}(?:t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?$/i.test(v))return "date-time";if(/^[A-Za-z0-9_-]{18,}$/.test(v))return "opaque";return "string";}
function endpoint(raw){try{const u=new URL(raw,location.href),types={};for(const [k,v] of u.searchParams.entries())(types[k]||(types[k]=new Set())).add(queryType(v));return {origin:u.origin,path:redact(u.pathname),queryKeys:[...new Set([...u.searchParams.keys()])],queryParamTypes:Object.fromEntries(Object.entries(types).map(([k,v])=>[k,[...v]])),hasQuery:!!u.search,hashPresent:!!u.hash};}catch{return {kind:typeof raw};}}
function typ(v){if(v===null)return "null";if(Array.isArray(v))return "array";if(v instanceof Blob)return "blob";if(v instanceof FormData)return "formdata";if(v instanceof URLSearchParams)return "urlsearchparams";return typeof v;}
function schema(v,d=0,budget={nodes:0}){const t=typ(v);if(d>8||budget.nodes++>=2000)return {type:t,truncated:true};if(t==="array"){const a=v.slice(0,4).map(x=>schema(x,d+1,budget));return {type:t,items:[...new Map(a.map(x=>[JSON.stringify(x),x])).values()]};}if(t==="object"&&!(v instanceof Blob)&&!(v instanceof FormData)&&!(v instanceof URLSearchParams)){const keys=Object.keys(v),p={};for(const k of keys.slice(0,200))p[k]=schema(v[k],d+1,budget);return {type:t,properties:p,truncated:keys.length>200||budget.nodes>=2000};}return {type:t};}
function body(b){if(b==null)return null;if(typeof b==="string"){if(b.length>MAX_SCHEMA_BYTES)return {encoding:"text",valueOmitted:true,length:b.length,skipped:"over-2mb"};try{return {encoding:"json",schema:schema(JSON.parse(b))};}catch{if(/^[^=&\s]+=[^&]*(?:&[^=&\s]+=[^&]*)*$/.test(b))return {encoding:"urlencoded",keys:[...new Set([...new URLSearchParams(b).keys()])],valuesOmitted:true};return {encoding:"text",valueOmitted:true,length:b.length};}}if(b instanceof URLSearchParams)return {encoding:"urlencoded",keys:[...new Set([...b.keys()])],valuesOmitted:true};if(b instanceof FormData)return {encoding:"formdata",keys:[...new Set([...b.keys()])],valuesOmitted:true};if(b instanceof Blob)return {encoding:"blob",mime:b.type,bytes:b.size};if(b instanceof ArrayBuffer)return {encoding:"arraybuffer",bytes:b.byteLength};return {encoding:typ(b),valueOmitted:true};}
function headerNames(h){try{if(h instanceof Headers)return [...h.keys()];if(Array.isArray(h))return h.map(x=>String(x[0]));if(h&&typeof h==="object")return Object.keys(h);}catch{}return [];}
const MAX_SCHEMA_BYTES=2*1024*1024;
async function readTextLimited(stream,limit){
 if(!stream?.getReader)return null;
 const reader=stream.getReader(),parts=[];
 let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(total+value.byteLength>limit){try{reader.cancel().catch(()=>{});}catch{}return null;}
   parts.push(value);total+=value.byteLength;
  }
 }finally{try{reader.releaseLock();}catch{}}
 const bytes=new Uint8Array(total);let offset=0;
 for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 return new TextDecoder().decode(bytes);
}
async function requestBodyFromRequest(request){
 try{
  const copy=request.clone(),mime=copy.headers.get("content-type")||"",length=Number(copy.headers.get("content-length")||0);
  if(!copy.body)return null;
  if(!/json|\+json|application\/x-www-form-urlencoded/i.test(mime))
   return {encoding:"request-stream",mime:mime||null,contentLength:length||null,valuesOmitted:true};
  if(length>MAX_SCHEMA_BYTES)return {encoding:"request-stream",mime,skipped:"over-2mb",valuesOmitted:true};
  const text=await readTextLimited(copy.body,MAX_SCHEMA_BYTES);
  if(text===null)return {encoding:"request-stream",mime,skipped:"over-2mb",valuesOmitted:true};
  if(/json|\+json/i.test(mime))return {encoding:"request-json",schema:schema(JSON.parse(text)),valuesOmitted:true};
  return {encoding:"urlencoded",keys:[...new Set([...new URLSearchParams(text).keys()])],valuesOmitted:true};
 }catch(e){return {encoding:"request-stream",inspectionError:String(e?.message||e),valuesOmitted:true};}
}
async function respSchema(r){
 const m=r.headers.get("content-type")||"",n=Number(r.headers.get("content-length")||0);
 if(!/json|\+json/i.test(m))return null;
 if(n>MAX_SCHEMA_BYTES)return {skipped:"over-2mb"};
 try{
  const copy=r.clone(),text=await readTextLimited(copy.body,MAX_SCHEMA_BYTES);
  if(text===null)return {skipped:"over-2mb"};
  return schema(JSON.parse(text));
 }catch{return {parse:"failed"};}
}
const nf=window.fetch;if(nf)window.fetch=function(input,init={}){if(!enabled)return nf.apply(this,arguments);init=init||{};const url=input instanceof Request?input.url:String(input),method=String(init.method||(input instanceof Request?input.method:"GET")).toUpperCase(),headers=headerNames(init.headers||(input instanceof Request?input.headers:null)),bodyPromise=Object.prototype.hasOwnProperty.call(init,"body")?Promise.resolve(body(init.body)):input instanceof Request?requestBodyFromRequest(input):Promise.resolve(null),start=new Date().toISOString(),t=performance.now();let p;
try{p=nf.apply(this,arguments);}catch(e){bodyPromise.then(requestBody=>emit({kind:"network",transport:"fetch",request:{url:endpoint(url),method,requestHeaderNames:headers,body:requestBody},startedAt:start,error:String(e?.message||e)})).catch(()=>{});throw e;}
return Promise.resolve(p).then(r=>{if(!enabled)return r;Promise.all([bodyPromise,respSchema(r)]).then(([requestBody,jsonSchema])=>emit({kind:"network",transport:"fetch",request:{url:endpoint(url),method,requestHeaderNames:headers,body:requestBody},response:{status:r.status,ok:r.ok,type:r.type,mime:r.headers.get("content-type"),contentLength:r.headers.get("content-length"),responseHeaderNames:[...r.headers.keys()],jsonSchema},startedAt:start,durationMs:Math.round(performance.now()-t)})).catch(()=>{});return r;},e=>{if(!enabled)throw e;bodyPromise.then(requestBody=>emit({kind:"network",transport:"fetch",request:{url:endpoint(url),method,requestHeaderNames:headers,body:requestBody},startedAt:start,error:String(e?.message||e)})).catch(()=>{});throw e;});};
const xm=new WeakMap(),xo=XMLHttpRequest.prototype.open,xs=XMLHttpRequest.prototype.send,xh=XMLHttpRequest.prototype.setRequestHeader;
XMLHttpRequest.prototype.open=function(m,u){xm.set(this,{method:String(m||"GET").toUpperCase(),url:endpoint(String(u)),headers:[]});return xo.apply(this,arguments);};
XMLHttpRequest.prototype.setRequestHeader=function(n){const x=xm.get(this);if(x)x.headers.push(String(n));return xh.apply(this,arguments);};
XMLHttpRequest.prototype.send=function(b){const x=xm.get(this)||{method:"?",url:null,headers:[]};x.start=new Date().toISOString();x.t=performance.now();try{x.body=body(b);}catch{x.body={inspectionError:"body-descriptor-failed",valuesOmitted:true};}this.addEventListener("loadend",()=>{if(!enabled)return;let js=null,bytes=null,mime="";try{mime=this.getResponseHeader("content-type")||"";if(/json|\+json/i.test(mime)){const declared=Number(this.getResponseHeader("content-length")||0);if(declared>MAX_SCHEMA_BYTES)js={skipped:"over-2mb"};else if(this.responseType==="json")js=schema(this.response);else if(this.responseText.length<MAX_SCHEMA_BYTES)js=schema(JSON.parse(this.responseText));else js={skipped:"over-2mb"};}try{bytes=this.responseText?.length??null;}catch{}}catch{js={parse:"failed"};}const rh=(this.getAllResponseHeaders()||"").split(/\r?\n/).map(z=>z.split(":")[0].trim()).filter(Boolean);
emit({kind:"network",transport:"xhr",request:{url:x.url,method:x.method,requestHeaderNames:[...new Set(x.headers)],body:x.body},response:{status:this.status,statusText:this.statusText,mime,responseHeaderNames:[...new Set(rh)],responseBytes:bytes,jsonSchema:js},startedAt:x.start,durationMs:Math.round(performance.now()-x.t)});},{once:true});return xs.apply(this,arguments);};
function label(el){
if(!el)return "";
const tag=el.tagName?.toLowerCase()||"",role=el.getAttribute?.("role")||"",semantic=/^(button|a|label|option|summary)$/.test(tag)||/^(button|menuitem|tab|link|checkbox|radio|switch|option|treeitem|combobox)$/.test(role),custom=el.hasAttribute?.("tabindex")||el.hasAttribute?.("aria-haspopup")||el.hasAttribute?.("aria-expanded")||el.hasAttribute?.("aria-controls")||el.hasAttribute?.("data-testid")||el.hasAttribute?.("data-action")||el.hasAttribute?.("onclick"),nav=!!el.closest?.("nav,[role='navigation'],[role='menu'],[role='menubar'],header"),heading=/^H[1-6]$/.test(el.tagName||""),row=!!el.closest?.("tr,[role='row'],.ant-table-row");
if(row&&!semantic&&!nav&&!heading)return "";
if(!semantic&&!custom&&!nav&&!heading)return "";
return String(el.innerText||el.textContent||"").replace(/\s+/g," ").trim().slice(0,180).replace(/\b\d{6,}\b/g,"{number}");
}
function attrs(el){const out={},deny=/^(value|srcdoc|nonce|on[a-z]+|password|token|authorization|cookie|secret)$/i;for(const a of [...(el.attributes||[])]){const n=a.name.toLowerCase();if(deny.test(n)||n.includes("password")||n.includes("token"))continue;if(n.startsWith("data-")&&!["data-testid","data-row-key"].includes(n)&&/(taxpayer|customer|person|document|file|account|task|user|voen|tin|fin)/i.test(n))continue;let v=String(a.value);if(/^(href|action|formaction|src)$/i.test(n))v=endpoint(v);else if(n==="data-row-key"){const parts=v.split("#");v=parts.map((part,i)=>i===0||i===parts.length-1?part:"{id}").join("#");}else if(v.length>600)v=v.slice(0,600)+"…";out[n]=v;}return out;}
function dom(){
const all=[...document.querySelectorAll("*")],known=new Set(all);for(let cursor=0;cursor<all.length;cursor++){const root=all[cursor].shadowRoot;if(!root)continue;for(const el of root.querySelectorAll("*"))if(!known.has(el)){known.add(el);all.push(el);}}const indexByElement=new Map(all.map((el,i)=>[el,i])),nodes=[],lim=Math.min(all.length,MAX);
for(let i=0;i<lim;i++){
const e=all[i],r=e.getBoundingClientRect(),s=getComputedStyle(e),p=e.parentElement||e.getRootNode?.().host||null,n={index:i,parentIndex:p?(indexByElement.get(p)??-1):-1,tag:e.tagName.toLowerCase(),attributes:attrs(e),visible:r.width>0&&r.height>0&&s.display!=="none"&&s.visibility!=="hidden"};
const l=label(e);if(l)n.label=l;
if(/^(input|select|textarea)$/.test(n.tag))n.formControl=true;
nodes.push(n);
}
return {total:all.length,captured:nodes.length,truncated:all.length>lim,nodes};
}
const assetCandidatesSeen=new Set();
function collectAssetCandidate(raw,scriptLike,files){
try{
const u=new URL(raw,location.href),p=u.pathname,lower=p.toLowerCase();
if(u.protocol!=="https:"||!p||p.endsWith("/")||/(?:^|\/)api(?:\/|$)/i.test(p)||lower.includes("file-storage")||lower.includes("/download/")||lower.includes("attachment"))return;
const knownExtension=/\.(?:m?js|cjs|css|map|json|svg|wasm|woff2?|ttf|otf|eot)$/i.test(p);
const extensionless=!/\.[^/]+$/.test(p);
if(!knownExtension&&!(scriptLike&&extensionless))return;
const url=u.href;
if(!assetCandidatesSeen.has(url)){assetCandidatesSeen.add(url);files.push(url);}
}catch{}
}
function resourceList(){
const list=[],files=[];
for(const e of performance.getEntriesByType("resource")){
if(!e.name)continue;
if(!seen.has(e.name)){
seen.add(e.name);
list.push({url:endpoint(e.name),initiatorType:e.initiatorType,durationMs:Math.round(e.duration||0),transferSize:e.transferSize||0,encodedBodySize:e.encodedBodySize||0,decodedBodySize:e.decodedBodySize||0});
}
const initiator=String(e.initiatorType||"").toLowerCase();
collectAssetCandidate(e.name,initiator==="script"||initiator==="css",files);
}
for(const script of document.scripts)if(script.src)collectAssetCandidate(script.src,true,files);
for(const link of document.querySelectorAll('link[rel~="stylesheet"],link[rel="modulepreload"],link[rel="preload"][as="script"]'))if(link.href)collectAssetCandidate(link.href,true,files);
return {list,files};
}
function keys(s){try{const a=[];for(let i=0;i<s.length;i++)a.push(s.key(i));return a.filter(Boolean);}catch{return [];}}
async function runtime(){let dbs=null,sw=[];try{if(indexedDB.databases)dbs=(await indexedDB.databases()).map(x=>({name:x.name,version:x.version}));}catch{}try{sw=(await navigator.serviceWorker?.getRegistrations?.()||[]).map(x=>({scope:x.scope,script:x.active?.scriptURL||null}));}catch{}return {localStorageKeyNames:keys(localStorage),sessionStorageKeyNames:keys(sessionStorage),indexedDbDatabases:dbs,serviceWorkers:sw,userAgent:navigator.userAgent,language:navigator.language,platform:navigator.platform,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}};}
function tableMetadata(){
 const out=[];
 const tables=[...document.querySelectorAll("table,[role='grid'],[role='table']")].slice(0,100);
 for(let index=0;index<tables.length;index++){
  const table=tables[index],headers=[...table.querySelectorAll("thead th,th,[role='columnheader']")].slice(0,80).map((cell,columnIndex)=>({
   columnIndex,
   label:String(cell.innerText||cell.textContent||"").replace(/\s+/g," ").trim().slice(0,120).replace(/\b\d{6,}\b/g,"{number}"),
   tag:cell.tagName.toLowerCase(),
   attributes:attrs(cell),
   colSpan:Number(cell.colSpan||cell.getAttribute("aria-colspan")||1)
  })).filter(x=>x.label||x.attributes["data-testid"]||x.attributes["aria-label"]);
  const rows=table.querySelectorAll("tbody tr,[role='row']").length;
  const rect=table.getBoundingClientRect(),style=getComputedStyle(table);
  out.push({index,tag:table.tagName.toLowerCase(),role:table.getAttribute("role")||null,attributes:attrs(table),headers,visible:rect.width>0&&rect.height>0&&style.display!=="none"&&style.visibility!=="hidden",visibleRowCount:rows,ariaRowCount:table.getAttribute("aria-rowcount")||null,virtualizationHint:table.querySelector("[aria-rowindex]")!==null});
 }
 return out;
}
function queryTypeMap(params){const out={};for(const [key,value] of params.entries())(out[key]||(out[key]=new Set())).add(queryType(value));return Object.fromEntries(Object.entries(out).map(([key,values])=>[key,[...values]]));}
function routeInfo(){const u=new URL(location.href);let hashRoute=null,hashQueryKeys=[],hashQueryParamTypes={};const raw=u.hash.replace(/^#!/,"").replace(/^#/,"");if(raw&&(raw.startsWith("/")||raw.includes("/"))){try{const h=new URL(raw.startsWith("/")?raw:"/"+raw,location.origin);hashRoute=redact(h.pathname);hashQueryKeys=[...new Set([...h.searchParams.keys()])];hashQueryParamTypes=queryTypeMap(h.searchParams);}catch{}}return {path:redact(u.pathname),queryKeys:[...new Set([...u.searchParams.keys()])],queryParamTypes:queryTypeMap(u.searchParams),hashRoute,hashQueryKeys,hashQueryParamTypes};}
async function take(reason){if(!enabled||!document.documentElement)return;if(shots>=MAX_SHOTS&&reason!=="manual-snapshot"){if(!shotLimitReported){shotLimitReported=true;emit({kind:"capture-diagnostic",code:"snapshot_limit",limit:MAX_SHOTS,time:new Date().toISOString()});}return;}const res=resourceList(),route=routeInfo(),r={kind:"dom-snapshot",reason,page:{origin:location.origin,...route,title:document.title.slice(0,140),readyState:document.readyState,time:new Date().toISOString()},dom:dom(),tables:tableMetadata(),frames:[...document.querySelectorAll("iframe,frame")].map(f=>({src:f.getAttribute("src")?endpoint(f.getAttribute("src")):null,title:(f.getAttribute("title")||"").slice(0,160),name:(f.getAttribute("name")||"").slice(0,120),sandbox:f.getAttribute("sandbox"),sameOrigin:(()=>{try{return f.contentWindow.location.origin===location.origin;}catch{return false;}})()})),scripts:[...document.scripts].map(x=>({src:x.src?endpoint(x.src):null,type:x.type||"classic",async:x.async,defer:x.defer})),stylesheets:[...document.querySelectorAll('link[rel~="stylesheet"]')].map(x=>({href:endpoint(x.href),media:x.media||null})),resources:res.list,runtime:await runtime()};
// Keep snapshots below the bridge/worker record cap rather than silently losing them.
// Retain a prefix of the DOM tree and explicitly mark any truncation.
const SNAPSHOT_BUDGET=1800000;
if(JSON.stringify(r).length>SNAPSHOT_BUDGET){
 const nodes=r.dom.nodes;let low=0,high=nodes.length;
 while(low<high){const mid=Math.ceil((low+high)/2);r.dom.nodes=nodes.slice(0,mid);if(JSON.stringify(r).length<=SNAPSHOT_BUDGET)low=mid;else high=mid-1;}
 r.dom.nodes=nodes.slice(0,low);r.dom.captured=low;r.dom.truncated=true;r.dom.truncationReason="record-size-budget";
 if(JSON.stringify(r).length>SNAPSHOT_BUDGET){r.resources=[];r.frames=[];r.scripts=[];r.stylesheets=[];r.tables=[];r.metadataTruncated=true;}
}
const stable={...r,reason:undefined,page:{...r.page,time:undefined}};const text=JSON.stringify(stable);let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}const hash=(h>>>0).toString(16);if(hash===last&&reason!=="manual-snapshot")return;last=hash;shots++;emit(r);if(res.files.length)postMessage({channel:C,kind:"assets",urls:res.files},"*");}
function schedule(why,ms=500){if(!enabled)return;clearTimeout(timer);timer=setTimeout(()=>take(why).catch(()=>{}),ms); }
document.addEventListener("click",e=>{if(!enabled)return;
const selector="button,a,label,summary,option,[role='button'],[role='link'],[role='menuitem'],[role='tab'],[role='checkbox'],[role='radio'],[role='switch'],[role='option'],[role='treeitem'],[role='combobox'],[data-testid],[data-action],[onclick],[tabindex]:not([tabindex='-1']),[aria-haspopup],[aria-expanded],[aria-controls],input[type='button'],input[type='submit'],input[type='checkbox'],input[type='radio']";
const el=e.target?.closest?.(selector);if(!el)return;
emit({kind:"user-interaction",event:"click",time:new Date().toISOString(),target:{tag:el.tagName?.toLowerCase(),attributes:attrs(el),label:label(el)}});
schedule("after-click",350);
},true);
document.addEventListener("input",e=>{if(!enabled)return;
const el=e.target;if(!el||!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName||""))return;
emit({kind:"user-interaction",event:"input-observed",time:new Date().toISOString(),target:{tag:el.tagName.toLowerCase(),attributes:attrs(el),control:{type:el.type||null,name:el.name||null,id:el.id||null,inputType:e.inputType||null,valuesCaptured:false}}});
schedule("after-input",650);
},true);
document.addEventListener("focusin",e=>{if(!enabled)return;
const el=e.target;if(!el?.matches?.("input,select,textarea,button,a,[role],[tabindex]"))return;
emit({kind:"user-interaction",event:"focus-in",time:new Date().toISOString(),target:{tag:el.tagName?.toLowerCase()||"",attributes:attrs(el),label:label(el),valuesCaptured:false}});
},true);
document.addEventListener("focusout",e=>{if(!enabled)return;
const el=e.target;if(!el?.matches?.("input,select,textarea,button,a,[role],[tabindex]"))return;
emit({kind:"user-interaction",event:"focus-out",time:new Date().toISOString(),target:{tag:el.tagName?.toLowerCase()||"",attributes:attrs(el),label:label(el),valuesCaptured:false}});
},true);
document.addEventListener("keydown",e=>{if(!enabled)return;
const safeKeys=["Enter","Escape","Tab","ArrowDown","ArrowUp","ArrowLeft","ArrowRight","Home","End","PageDown","PageUp"," ","Spacebar"];
if(!safeKeys.includes(e.key))return;
const el=e.target?.closest?.("button,a,[role],[tabindex],input,select,textarea")||e.target;
emit({kind:"user-interaction",event:"keyboard-navigation",time:new Date().toISOString(),key:e.key,target:{tag:el?.tagName?.toLowerCase()||"",attributes:attrs(el),label:label(el)},modifiers:{alt:e.altKey,ctrl:e.ctrlKey,meta:e.metaKey,shift:e.shiftKey}});
schedule("after-keyboard",350);
},true);
document.addEventListener("pointerover",e=>{if(!enabled)return;
const el=e.target?.closest?.("button,a,[role='menuitem'],[role='tab'],[aria-haspopup],[aria-expanded],[tabindex]:not([tabindex='-1'])");
if(!el||el.contains(e.relatedTarget))return;
emit({kind:"user-interaction",event:"pointer-enter",time:new Date().toISOString(),target:{tag:el.tagName?.toLowerCase()||"",attributes:attrs(el),label:label(el)}});
schedule("after-pointer-enter",400);
},true);
document.addEventListener("scroll",()=>schedule("scroll",700),{capture:true,passive:true});
document.addEventListener("change",e=>{if(!enabled)return;
const el=e.target;if(!el||!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName||""))return;
const control={type:el.type||null,name:el.name||null,id:el.id||null,selectedIndex:el instanceof HTMLSelectElement?el.selectedIndex:null,optionCount:el instanceof HTMLSelectElement?el.options.length:null};
emit({kind:"user-interaction",event:"control-change-observed",time:new Date().toISOString(),target:{tag:el.tagName.toLowerCase(),attributes:attrs(el),control,valuesCaptured:false}});
schedule("after-control-change",350);
},true);
document.addEventListener("submit",e=>{if(!enabled)return;const f=e.target;if(!(f instanceof HTMLFormElement))return;emit({kind:"user-interaction",event:"form-submit-observed",time:new Date().toISOString(),form:{attributes:attrs(f),fields:[...f.elements].map(x=>({tag:x.tagName?.toLowerCase(),name:x.name||null,type:x.type||null,id:x.id||null}))},valuesCaptured:false});},true);
function emitRoute(via){emit({kind:"route-change",via,...routeInfo(),time:new Date().toISOString()});schedule("route-change");}
window.addEventListener("hashchange",()=>emitRoute("hashchange"));
window.addEventListener("popstate",()=>emitRoute("popstate"));
for(const name of ["pushState","replaceState"]){const native=history[name];history[name]=function(){const r=native.apply(this,arguments);emitRoute(name);return r;};}
// Proxy preserves native static constants, constructor arguments, and subclass semantics.
try{const N=window.WebSocket;if(N)window.WebSocket=new Proxy(N,{construct(target,args,newTarget){const instance=Reflect.construct(target,args,newTarget);try{emit({kind:"network",transport:"websocket",request:{url:endpoint(args[0]),protocolCount:Array.isArray(args[1])?args[1].length:args[1]?1:0}});}catch{}return instance;}});}catch{}
try{const N=window.EventSource;if(N)window.EventSource=new Proxy(N,{construct(target,args,newTarget){const instance=Reflect.construct(target,args,newTarget);try{emit({kind:"network",transport:"eventsource",request:{url:endpoint(args[0]),withCredentials:!!args[1]?.withCredentials}});}catch{}return instance;}});}catch{}
try{const beacon=navigator.sendBeacon?.bind(navigator);if(beacon)navigator.sendBeacon=function(u,data){if(!enabled)return beacon(u,data);const start=new Date().toISOString(),result=beacon(u,data);emit({kind:"network",transport:"sendBeacon",request:{url:endpoint(u),method:"POST",body:body(data)},response:{queued:result},startedAt:start});return result;};}catch{}
window.addEventListener("message",e=>{
if(e.source!==window||e.data?.channel!==C)return;
if(e.data.command==="SNAPSHOT")schedule("manual-snapshot",0);
if(e.data.command==="STOP"){enabled=false;clearTimeout(timer);mo.disconnect();}
if(e.data.command==="START"){enabled=true;begin();}
});
const mo=new MutationObserver(()=>schedule("dom-mutation",700)),begin=()=>{if(!document.documentElement)return;try{performance.setResourceTimingBufferSize(2000);}catch{}mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-expanded","aria-hidden","aria-selected","class","hidden","open"]});schedule("initial-page",350);};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",begin,{once:true});else begin();
})();
