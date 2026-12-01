"use strict";
const DB="avis_raw_capture",VERSION=1,MAX_RECORDS=100000,MAX_ASSETS=1000,FILE_LIMIT=32*1024*1024,TOTAL_LIMIT=256*1024*1024,IDS=["avis-raw-main","avis-raw-bridge"];
function openDb(){return new Promise((ok,no)=>{const r=indexedDB.open(DB,VERSION);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains("sessions"))d.createObjectStore("sessions",{keyPath:"id"});for(const n of ["records","assets"])if(!d.objectStoreNames.contains(n)){const s=d.createObjectStore(n,{keyPath:"id",...(n==="records"?{autoIncrement:true}:{})});s.createIndex("sessionId","sessionId",{unique:false});}};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);}),done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=()=>no(t.error);t.onabort=()=>no(t.error);});
let webCaptureClosing=false;
const pendingNetwork=new Set();
const state=async()=>(await chrome.storage.local.get("capState")).capState||null,save=async s=>chrome.storage.local.set({capState:s});
let stateWriteQueue=Promise.resolve();
function patchState(patch){
 const job=stateWriteQueue.then(async()=>{
  const current=await state();if(!current)return null;
  const delta=typeof patch==="function"?patch(current):patch;
  const next={...current,...delta};await save(next);return next;
 });
 stateWriteQueue=job.catch(()=>{});
 return job;
}
function redact(p){return String(p||"").replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,"{uuid}").replace(/\b[0-9]{7,}\b/g,"{number}").replace(/\b[A-Za-z0-9_-]{18,}\b/g,"{opaque-id}");}
async function record(data,sender){const allowedKinds=new Set(["dom-snapshot","user-interaction","route-change","network","capture-diagnostic","raw-network","raw-body-start","raw-body-chunk","raw-body-end"]);if(!data||typeof data!=="object"||!allowedKinds.has(data.kind)||JSON.stringify(data).length>2*1024*1024)return {ignored:true,reason:"invalid-page-record"};const s=await state();if(!s?.active)return {ignored:true};if(data.kind.startsWith("raw-")&&!s.rawMode)return {ignored:true,reason:"raw-mode-disabled"};if(sender.tab?.id!==s.tabId)return {ignored:true,reason:"outside-session-tab"};let o="";try{o=new URL(sender.url).origin;}catch{}if(o!==s.origin)return {ignored:true};const d=await openDb();try{const t=d.transaction("records","readonly"),n=await req(t.objectStore("records").index("sessionId").count(s.sid));if(n>=MAX_RECORDS)return {limit:"records"};const w=d.transaction("records","readwrite");w.objectStore("records").add({sessionId:s.sid,time:new Date().toISOString(),frameId:sender.frameId??null,tabId:sender.tab?.id??null,page:o+redact(new URL(sender.url).pathname),ingestSource:"main-world-bridge",data});await done(w);await patchState(current=>current.sid===s.sid?{records:(current.records||0)+1,...(data.kind==="capture-diagnostic"&&data.code==="snapshot_limit"?{diagnostics:{...(current.diagnostics||{}),snapshot_limit:(current.diagnostics?.snapshot_limit||0)+1}}:{})}:{});return {ok:true};}finally{d.close();}}
function assetUrl(raw,origin,allowedOrigins=[origin],preserveQuery=false){try{const u=new URL(raw,origin);if(u.protocol!=="https:"||u.username||u.password||!allowedOrigins.includes(u.origin))return null;const p=u.pathname,lower=p.toLowerCase();if(!p||p.endsWith("/")||/(?:^|\/)api(?:\/|$)/i.test(p)||lower.includes("file-storage")||lower.includes("/download/")||lower.includes("attachment"))return null;const allowedExtension=/\.(?:m?js|cjs|css|map|json|svg|wasm|woff2?|ttf|otf|eot)$/i.test(p),extensionless=!/\.[^/]+$/.test(p);if(!allowedExtension&&!extensionless)return null;if(!preserveQuery)u.search="";u.hash="";return u.href;}catch{return null;}}
async function readLimitedBytes(response,limit){
 const reader=response.body?.getReader?.();
 if(!reader)return null;
 const parts=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(total+value.byteLength>limit){try{await reader.cancel();}catch{}return null;}
   parts.push(value);total+=value.byteLength;
  }
 }finally{try{reader.releaseLock();}catch{}}
 const bytes=new Uint8Array(total);let offset=0;
 for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 return bytes.buffer;
}
async function assetOnce(raw){const s=await state();if(!s?.active)return {ignored:true};const url=assetUrl(raw,s.origin,s.allowedOrigins||[s.origin],s.rawMode===true);if(!url)return {skip:"not-static-or-origin-not-approved"};const idBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(url)),id=s.sid+"|"+[...new Uint8Array(idBytes)].map(x=>x.toString(16).padStart(2,"0")).join(""),d=await openDb();let timeout;try{const ex=d.transaction("assets","readonly");if(await req(ex.objectStore("assets").get(id)))return {duplicate:true};const ct=d.transaction("assets","readonly"),n=await req(ct.objectStore("assets").index("sessionId").count(s.sid));if(n>=MAX_ASSETS||(s.bytes||0)>=TOTAL_LIMIT)return {limit:true};const targetOrigin=new URL(url).origin,controller=new AbortController();timeout=setTimeout(()=>controller.abort(),15000);const r=await fetch(url,{credentials:targetOrigin===s.origin?"include":"omit",cache:"force-cache",redirect:"error",signal:controller.signal});if(!r.ok)return {status:r.status};if((r.headers.get("content-disposition")||"").toLowerCase().includes("attachment"))return {skip:"attachment"};const mime=(r.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();if(!/javascript|ecmascript|text\/css|application\/json|image\/svg\+xml|font\/|application\/font|application\/wasm|x-font/i.test(mime)&&!(s.rawMode&&/^(?:text\/plain|application\/octet-stream)$/.test(mime)&&/\.(?:m?js|cjs|css|map|json|svg|wasm|woff2?|ttf|otf|eot)$/i.test(new URL(url).pathname)))return {skip:"mime",mime};const size=Number(r.headers.get("content-length")||0);if(size>FILE_LIMIT)return {skip:"file-limit"};const remaining=TOTAL_LIMIT-(s.bytes||0),data=await readLimitedBytes(r,Math.min(FILE_LIMIT,remaining));if(!data||!data.byteLength)return {skip:"size-limit"};const latest=await state();if(!latest?.active||latest.sid!==s.sid)return {ignored:true,reason:"session-stopped-during-download"};if(data.byteLength>TOTAL_LIMIT-(latest.bytes||0))return {skip:"size-limit"};const u=new URL(url),shortHash=[...new Uint8Array(idBytes)].slice(0,6).map(x=>x.toString(16).padStart(2,"0")).join(""),safePath=u.hostname+redact(u.pathname),path=shortHash+"/"+safePath.replace(/[^a-zA-Z0-9._/-]/g,"_").slice(0,200);const w=d.transaction("assets","readwrite");w.objectStore("assets").add({id,sessionId:s.sid,url:s.rawMode?u.href:u.origin+redact(u.pathname),filePath:path,mime,bytes:data.byteLength,time:new Date().toISOString(),data});await done(w);await patchState(current=>current.sid===s.sid?{assets:(current.assets||0)+1,bytes:(current.bytes||0)+data.byteLength}:{});if(/javascript|ecmascript|text\/css/.test(mime)){const text=new TextDecoder().decode(data);for(const m of [...text.matchAll(/sourceMappingURL=([^\s*]+)/g)].slice(0,8)){try{const map=new URL(m[1],url);if((s.allowedOrigins||[s.origin]).includes(map.origin)&&map.pathname.endsWith(".map"))asset(map.href).catch(()=>{});}catch{}}}return {ok:true,bytes:data.byteLength,mime};}catch(e){return {error:String(e?.message||e)};}finally{clearTimeout(timeout);d.close();}}
let assetQueue=Promise.resolve();
function asset(raw){
 const task=assetQueue.then(async()=>{
  const session=await state(),result=await assetOnce(raw);
  const key=result.ok?"saved":result.duplicate?"duplicate":result.limit?"limit":result.status?"http-error":result.error?"fetch-error":result.skip||result.reason||"ignored";
  if(session?.sid)await patchState(current=>current.sid===session.sid?{assetOutcomes:{...(current.assetOutcomes||{}),[key]:(current.assetOutcomes?.[key]||0)+1}}:{});
  return result;
 });assetQueue=task.catch(()=>{});return task;
}
async function handle(m,sender){if(["START","STOP","ADD_ORIGIN"].includes(m?.type)){let senderOrigin="";try{senderOrigin=new URL(sender.url||"").origin;}catch{}const extensionOrigin=new URL(chrome.runtime.getURL("")).origin;if(senderOrigin!==extensionOrigin)throw Error("Capture idarəetmə əmri yalnız extension popup-dan qəbul edilir.");}if(m?.type==="START"){webCaptureClosing=false;const previous=await state();if(previous?.sid)throw Error("Əvvəlki capture sessiyasını əvvəlcə JSON/ZIP ixrac et və ya sil.");const origin=String(m.origin||""),u=new URL(origin);if(u.protocol!=="https:"||u.origin!==origin)throw Error("HTTPS origin tələb olunur.");if(!await chrome.permissions.contains({origins:[origin+"/*"]}))throw Error("Portal origin üçün Chrome host icazəsi yoxdur.");const tabId=Number(m.tabId);if(!Number.isInteger(tabId)||tabId<0)throw Error("Capture üçün başlanğıc tabı müəyyən edilməyib.");const savedHosts=await chrome.storage.local.get("approvedOrigins"),saved=Array.isArray(savedHosts.approvedOrigins)?savedHosts.approvedOrigins.filter(x=>typeof x==="string"&&/^https:\/\/[^/]+$/.test(x)):[],permissionResults=await Promise.all(saved.map(async host=>await chrome.permissions.contains({origins:[host+"/*"]})?host:null)),approved=permissionResults.filter(Boolean);const s={active:true,rawMode:m.rawMode===true,sid:"avis-"+Date.now()+"-"+crypto.randomUUID(),origin,tabId,allowedOrigins:[...new Set([origin,...approved])],startedAt:new Date().toISOString(),records:0,assets:0,bytes:0,assetOutcomes:{},diagnostics:{}};const d=await openDb();try{const t=d.transaction("sessions","readwrite");t.objectStore("sessions").put({id:s.sid,...s,completedAt:null});await done(t);}finally{d.close();}await save(s);return {ok:true,state:s};}
if(m?.type==="STOP"){
 webCaptureClosing=true;
 try{
  const deadline=Date.now()+25000;
  for(;;){const observed=assetQueue,remaining=deadline-Date.now();if(remaining<=0)throw Error("Asset növbəsi hələ tamamlanmayıb; Dayandır düyməsini yenidən basın.");
   let timer;try{await Promise.race([observed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Asset növbəsi hələ tamamlanmayıb; yenidən cəhd edin.")),remaining);})]);}finally{clearTimeout(timer);}
   if(observed===assetQueue)break;
  }
  await Promise.allSettled([...pendingNetwork]);
 }catch(e){webCaptureClosing=false;throw e;}
 const completedAt=new Date().toISOString();const s=await patchState({active:false,completedAt});if(!s)return {ok:true};const d=await openDb();try{const t=d.transaction("sessions","readwrite"),st=t.objectStore("sessions"),old=await req(st.get(s.sid));if(old)st.put({...old,active:false,completedAt,tabId:s.tabId,allowedOrigins:s.allowedOrigins,records:s.records,assets:s.assets,bytes:s.bytes,assetOutcomes:s.assetOutcomes||{},diagnostics:s.diagnostics||{}});await done(t);}finally{d.close();}return {ok:true,state:s};}
if(m?.type==="ADD_ORIGIN"){
 const u=new URL(String(m.origin||""));if(u.protocol!=="https:"||u.origin!==m.origin||u.pathname!=="/"||u.search||u.hash||u.port)throw Error("Yalnız port-suz dəqiq HTTPS origin qəbul edilir.");if(!await chrome.permissions.contains({origins:[u.origin+"/*"]}))throw Error("Bu host üçün Chrome icazəsi təsdiqlənməyib.");
 const savedHosts=await chrome.storage.local.get("approvedOrigins"),approved=[...new Set([...(Array.isArray(savedHosts.approvedOrigins)?savedHosts.approvedOrigins:[]),u.origin])];
 await chrome.storage.local.set({approvedOrigins:approved});
 const s=await state();
 if(s?.sid){
  const updated=await patchState(current=>current.sid===s.sid?{allowedOrigins:[...new Set([...(current.allowedOrigins||[current.origin]),u.origin])]}:{});
  if(updated?.sid===s.sid){const d=await openDb();try{const tx=d.transaction("sessions","readwrite"),store=tx.objectStore("sessions"),old=await req(store.get(s.sid));if(old)store.put({...old,allowedOrigins:updated.allowedOrigins});await done(tx);}finally{d.close();}}
 }
 return {ok:true,state:s,allowedOrigins:approved};
}
if(m?.type==="STATE"){const s=await state();let o="";try{o=new URL(sender.url).origin;}catch{}return {state:s,captureFrame:Boolean(s?.active&&sender.tab?.id===s.tabId&&o===s.origin)};}
if(m?.type==="DIAGNOSTICS"){
 const s=await state();let o="";try{o=new URL(sender.url).origin;}catch{}
 if(!s?.active||sender.tab?.id!==s.tabId||o!==s.origin)return {ignored:true};
 const allowed=new Set(["invalid_record","oversized_record","bridge_queue_overflow","record_limit","worker_rejected","delivery_failed","asset_delivery_failed","asset_queue_overflow","state_unavailable"]);
 await patchState(current=>{if(current.sid!==s.sid)return {};const totals={...(current.diagnostics||{})};for(const [key,n] of Object.entries(m.counts||{}))if(allowed.has(key)&&Number.isSafeInteger(n)&&n>0&&n<=100000)totals[key]=(totals[key]||0)+n;return {diagnostics:totals};});return {ok:true};
}if(m?.type==="RECORD")return record(m.data,sender);if(m?.type==="ASSETS"){const s=await state();let senderOrigin="";try{senderOrigin=new URL(sender.url||"").origin;}catch{}if(!s?.active||sender.tab?.id!==s.tabId||senderOrigin!==s.origin)return {ignored:true,reason:"outside-session-tab-or-origin"};const out=[];for(const u of (m.urls||[]).slice(0,100))out.push(await asset(u));
return {ok:true,out};}return {ignored:true};}
chrome.runtime.onMessage.addListener((m,s,reply)=>{handle(m,s).then(reply).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true;});
chrome.runtime.onStartup.addListener(async()=>{
const s=await state();
if(s?.active){
const completedAt=new Date().toISOString(),stopped=await patchState({active:false,completedAt});
if(stopped?.sid){
const d=await openDb();
try{
const tx=d.transaction("sessions","readwrite"),store=tx.objectStore("sessions"),old=await req(store.get(stopped.sid));
if(old)store.put({...old,active:false,completedAt,tabId:stopped.tabId,allowedOrigins:stopped.allowedOrigins,records:stopped.records,assets:stopped.assets,bytes:stopped.bytes,assetOutcomes:stopped.assetOutcomes||{},diagnostics:stopped.diagnostics||{}});
await done(tx);
}finally{d.close();}
}
}
try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
});


// Browser-level network observations. Metadata mode stores names only;
// explicitly enabled raw mode additionally stores accessible values.
// These listeners do not block or modify requests.
function queryType(v) {
  if (v === "") return "empty";
  if (/^(?:true|false)$/i.test(v)) return "boolean";
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return "number";
  if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(v)) return "uuid";
  if (/^\d{4}-\d{2}-\d{2}(?:t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?$/i.test(v)) return "date-time";
  if (/^[A-Za-z0-9_-]{18,}$/.test(v)) return "opaque";
  return "string";
}

function requestDescriptor(raw) {
  try {
    const u = new URL(raw);
    const types = {};
    for (const [key, value] of u.searchParams.entries()) {
      (types[key] || (types[key] = new Set())).add(queryType(value));
    }
    return {
      origin: u.origin,
      path: redact(u.pathname),
      queryKeys: [...new Set([...u.searchParams.keys()])],
      queryParamTypes: Object.fromEntries(Object.entries(types).map(([key, values]) => [key, [...values]])),
      hasQuery: Boolean(u.search)
    };
  } catch {
    return null;
  }
}

function jsonValueSchema(value, depth = 0, state = { nodes: 0 }) {
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (depth > 8 || state.nodes++ >= 2000) return { type, truncated: true };
  if (type === "array") {
    const items = value.slice(0, 4).map(item => jsonValueSchema(item, depth + 1, state));
    const unique = [...new Map(items.map(item => [JSON.stringify(item), item])).values()];
    return { type, items: unique };
  }
  if (type === "object") {
    const keys = Object.keys(value);
    const properties = {};
    for (const key of keys.slice(0, 200)) {
      properties[key] = jsonValueSchema(value[key], depth + 1, state);
    }
    return { type, properties, truncated: keys.length > 200 || state.nodes >= 2000 };
  }
  return { type };
}

function requestBodyJsonSchema(raw, byteLength) {
  const limit = 2 * 1024 * 1024;
  if (!Array.isArray(raw) || !byteLength || byteLength > limit) return null;
  try {
    const chunks = raw.map(part => {
      const bytes = part?.bytes;
      if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
      if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return new Uint8Array(0);
    });
    const merged = new Uint8Array(byteLength);
    let offset = 0;
    for (const chunk of chunks) {
      if (offset + chunk.byteLength > merged.byteLength) return null;
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (offset !== byteLength) return null;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(merged);
    return jsonValueSchema(JSON.parse(text));
  } catch {
    return null;
  }
}

function requestBodyDescriptor(body) {
  if (!body) return null;
  const formKeys = body.formData ? Object.keys(body.formData) : [];
  const raw = Array.isArray(body.raw) ? body.raw : [];
  const rawBytes = raw.reduce((total, part) => total + (part?.bytes?.byteLength || 0), 0);
  const jsonSchema = formKeys.length ? null : requestBodyJsonSchema(raw, rawBytes);
  return {
    error: body.error || null,
    encoding: formKeys.length ? "formdata" : jsonSchema ? "json" : raw.length ? "raw-or-unrecognized" : "unknown",
    formFieldNames: formKeys,
    rawPartCount: raw.length,
    rawByteLength: rawBytes,
    jsonSchema,
    valuesOmitted: true
  };
}

async function saveWebRequestEvent(details, phase) {
  const s = await state();
  if (!s?.active) return;
  const requestUrl = requestDescriptor(details.url);
  if (!requestUrl) return;

  let initiatorOrigin = null;
  try { initiatorOrigin = details.initiator ? new URL(details.initiator).origin : null; } catch {}
  const allowedOrigins = s.allowedOrigins || [s.origin];
  if (Number.isInteger(s.tabId) && details.tabId !== s.tabId) return;
  if (!allowedOrigins.includes(requestUrl.origin)) return;
  if (requestUrl.origin !== s.origin && initiatorOrigin !== s.origin && details.tabId !== s.tabId) return;

  const record = {
    kind: "browser-network-event",
    source: "chrome.webRequest",
    phase,
    requestId: details.requestId || null,
    method: details.method || null,
    resourceType: details.type || null,
    url: requestUrl,
    initiatorOrigin,
    documentUrl: details.documentUrl ? requestDescriptor(details.documentUrl) : null,
    tabId: Number.isInteger(details.tabId) ? details.tabId : null,
    frameId: Number.isInteger(details.frameId) ? details.frameId : null,
    parentFrameId: Number.isInteger(details.parentFrameId) ? details.parentFrameId : null,
    timestamp: Number.isFinite(details.timeStamp)
      ? new Date(details.timeStamp).toISOString()
      : new Date().toISOString()
  };

  if (s.rawMode) {
    record.rawUrl = details.url;
    if (Array.isArray(details.requestHeaders)) record.rawRequestHeaders = details.requestHeaders;
    if (Array.isArray(details.responseHeaders)) record.rawResponseHeaders = details.responseHeaders;
    // Browser-level bodies can include large binary uploads. Store a bounded prefix and report truncation.
    if (details.requestBody) {
      const rb = details.requestBody, raw = Array.isArray(rb.raw) ? rb.raw : [];
      const parts = []; let remaining = 256 * 1024, truncated = false;
      for (const part of raw) {
        if (part.file) { parts.push({filePath:part.file}); continue; }
        if (!part.bytes) continue;
        const bytes = new Uint8Array(part.bytes), n = Math.min(bytes.length, remaining);
        let binary = ""; for (let i=0;i<n;i+=16384) binary += String.fromCharCode(...bytes.subarray(i,Math.min(i+16384,n)));
        parts.push({encoding:"base64",data:btoa(binary),originalBytes:bytes.length});
        remaining-=n; if(n<bytes.length) truncated=true;
      }
      const formJson=JSON.stringify(rb.formData||null);
      record.rawRequestBody={raw:parts,formData:formJson.length<=256*1024?rb.formData||null:null,formDataTruncated:formJson.length>256*1024,truncated,error:rb.error||null};
    }
  }
  if (details.requestBody) {
    record.requestBody = requestBodyDescriptor(details.requestBody);
  }
  if (Array.isArray(details.requestHeaders)) {
    record.requestHeaderNames = [...new Set(details.requestHeaders.map(x => x.name).filter(Boolean))];
  }
  if (Array.isArray(details.responseHeaders)) {
    record.responseHeaderNames = [...new Set(details.responseHeaders.map(x => x.name).filter(Boolean))];
    const contentType = details.responseHeaders.find(x => x.name?.toLowerCase() === "content-type");
    const contentLength = details.responseHeaders.find(x => x.name?.toLowerCase() === "content-length");
    record.contentType = contentType?.value || null;
    record.contentLength = contentLength?.value || null;
  }
  if (Number.isInteger(details.statusCode)) record.statusCode = details.statusCode;
  if (details.statusLine) record.statusLine = details.statusLine;
  if (details.error) record.error = details.error;
  if (typeof details.fromCache === "boolean") record.fromCache = details.fromCache;

  const latest=await state();if(!latest?.active||latest.sid!==s.sid)return;
  const db = await openDb();
  try {
    const readTx = db.transaction("records", "readonly");
    const count = await req(readTx.objectStore("records").index("sessionId").count(s.sid));
    if (count >= MAX_RECORDS) {await patchState(current=>current.sid===s.sid?{diagnostics:{...(current.diagnostics||{}),record_limit:(current.diagnostics?.record_limit||0)+1}}:{});return;}
    const writeTx = db.transaction("records", "readwrite");
    writeTx.objectStore("records").add({
      sessionId: s.sid,
      time: new Date().toISOString(),
      page: initiatorOrigin || requestUrl.origin,
      data: record
    });
    await done(writeTx);
    await patchState(current=>current.sid===s.sid?{records:(current.records||0)+1}:{});
  } finally {
    db.close();
  }
}

function addPassiveWebRequestListener(event, phase, extraInfo = []) {
  if (!chrome.webRequest?.[event]) return;
  chrome.webRequest[event].addListener(
    details => {
      if(webCaptureClosing)return;
      const task=saveWebRequestEvent(details, phase).catch(() => patchState(current=>({diagnostics:{...(current.diagnostics||{}),browser_network_error:(current.diagnostics?.browser_network_error||0)+1}})).catch(()=>{}));
      pendingNetwork.add(task);
      task.finally(() => pendingNetwork.delete(task));
    },
    { urls: ["https://*/*"] },
    extraInfo
  );
}

addPassiveWebRequestListener("onBeforeRequest", "before-request", ["requestBody"]);
addPassiveWebRequestListener("onBeforeSendHeaders", "before-send-headers", ["requestHeaders", "extraHeaders"]);
addPassiveWebRequestListener("onHeadersReceived", "headers-received", ["responseHeaders", "extraHeaders"]);
addPassiveWebRequestListener("onCompleted", "completed");
addPassiveWebRequestListener("onErrorOccurred", "error");
