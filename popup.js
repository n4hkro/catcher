"use strict";
const IDS=["avis-raw-main","avis-raw-bridge"],DB="avis_raw_capture",V=1,$=id=>document.getElementById(id);
let feedbackUntil=0,stopping=false;
function say(m){$("status").textContent=m;feedbackUntil=Date.now()+7000;}
async function tabInfo(){const [t]=await chrome.tabs.query({active:true,currentWindow:true});if(!t?.id||!t.url)throw Error("Aktiv tab tapılmadı.");const u=new URL(t.url);if(u.protocol!=="https:")throw Error("HTTPS portal səhifəsini aç.");return {tab:t,origin:u.origin};}
function openDb(){return new Promise((ok,no)=>{const r=indexedDB.open(DB,V);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}
async function all(name,sid){const d=await openDb();try{const r=d.transaction(name,"readonly").objectStore(name).index("sessionId").getAll(sid);return await new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result||[]);r.onerror=()=>no(r.error);});}finally{d.close();}}
async function count(name,sid){const d=await openDb();try{const r=d.transaction(name,"readonly").objectStore(name).index("sessionId").count(sid);return await new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result||0);r.onerror=()=>no(r.error);});}finally{d.close();}}
async function one(sid){const d=await openDb();try{const r=d.transaction("sessions","readonly").objectStore("sessions").get(sid);return await new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}finally{d.close();}}
async function erase(sid){const d=await openDb();try{for(const n of ["records","assets"]){const rt=d.transaction(n,"readonly"),ks=await new Promise((ok,no)=>{const r=rt.objectStore(n).index("sessionId").getAllKeys(sid);r.onsuccess=()=>ok(r.result||[]);r.onerror=()=>no(r.error);});const w=d.transaction(n,"readwrite");ks.forEach(k=>w.objectStore(n).delete(k));await new Promise((ok,no)=>{w.oncomplete=ok;w.onerror=()=>no(w.error);});}const t=d.transaction("sessions","readwrite");t.objectStore("sessions").delete(sid);await new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=()=>no(t.error);});}finally{d.close();}}
async function getState(){return (await chrome.runtime.sendMessage({type:"STATE"}))?.state||null;}
async function sendFrameCommand(command){
 const s=await getState();if(!s?.tabId)throw Error("Capture başladılan tab tapılmadı.");
 await chrome.scripting.executeScript({
  target:{tabId:s.tabId,allFrames:true},
  world:"MAIN",
  func:(channel,cmd)=>window.postMessage({channel,command:cmd},"*"),
  args:["__AVIS_RAW_CAPTURE_V1__",command]
 });
}
function fmt(n){return n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KB":(n/1048576).toFixed(1)+" MB";}
async function refresh(){
try{
 const s=await getState(),savedHosts=await chrome.storage.local.get("approvedOrigins");
 $("origin").textContent=s?.origin||"Aktiv portal tabı yoxlanılır…";
 const hosts=[...new Set([...(s?.allowedOrigins||[]),...(Array.isArray(savedHosts.approvedOrigins)?savedHosts.approvedOrigins:[])])];
 $("allowedHosts").textContent=hosts.length?"İcazəli origin-lər: "+hosts.join(", "):"Əlavə host icazəsi yoxdur.";
 if(s?.sid){
  const [records,assets]=await Promise.all([count("records",s.sid),count("assets",s.sid)]);
  $("records").textContent=records;
  $("assets").textContent=assets;
  $("bytes").textContent=fmt(s.bytes||0);
 }else{
  $("records").textContent="0";
  $("assets").textContent="0";
  $("bytes").textContent="0 B";
 }
 $("start").disabled=Boolean(s?.sid);
 $("rawMode").disabled=Boolean(s?.sid);
 $("stop").disabled=!s?.active||stopping;
 const issues=s?.diagnostics&&Object.keys(s.diagnostics).length?"Capture xətaları: "+JSON.stringify(s.diagnostics):"Bridge-də qeydə alınmış itki yoxdur (tamlıq zəmanəti deyil).";
 const failedAssets=Object.fromEntries(Object.entries(s?.assetOutcomes||{}).filter(([key,n])=>!['saved','duplicate'].includes(key)&&n));
 $("diagnostics").textContent=issues+(Object.keys(failedAssets).length?" Asset problemləri: "+JSON.stringify(failedAssets):"");
 $("snapshot").disabled=!s?.active;
 $("verify").disabled=!s?.sid||Boolean(s?.active)||stopping;
 $("json").disabled=!s?.sid;
 $("zip").disabled=!s?.sid;
 $("clear").disabled=!s?.sid||Boolean(s?.active);
 if(Date.now()>=feedbackUntil) say(s?.active
  ?"Capture aktivdir — portal bölmələrini özün gəz."
  :s?.sid
   ?"Capture dayandırılıb; əvvəlcə JSON/ZIP ixrac et və ya sessiyanı sil, sonra yenisini başlat."
   :"Hazırdır.");
}catch(e){say("Status xətası: "+e.message);}
}
async function start(){
 $("start").disabled=true;
 let sessionStarted=false;
 try{
  const {tab,origin}=await tabInfo();
  const rawMode=$("rawMode").checked;
  if(rawMode&&!confirm("DİQQƏT: sorğu/cavab, DOM, forma və storage dəyərləri, URL-lər, header-lər, şifrə, token/cookie, şəxsi məlumat və sənədlər şifrəsiz lokal export-a düşə bilər. Yalnız icazəli sistemlərdə istifadə edin və paylaşmazdan əvvəl təmizləyin. Davam edilsin?"))throw Error("Tam capture ləğv edildi.");
  if(!await chrome.permissions.request({origins:[origin+"/*"]}))throw Error("Origin icazəsi verilmədi.");
  const r=await chrome.runtime.sendMessage({type:"START",origin,tabId:tab.id,rawMode});
  if(!r?.ok)throw Error(r?.error||"Başlama xətası.");
  sessionStarted=true;
  try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
  await chrome.scripting.registerContentScripts([
   {id:IDS[1],matches:[origin+"/*"],js:["bridge.js"],runAt:"document_start",persistAcrossSessions:true,allFrames:true,world:"ISOLATED"},
   {id:IDS[0],matches:[origin+"/*"],js:rawMode?["raw-payload.js","capture-main.js"]:["capture-main.js"],runAt:"document_start",persistAcrossSessions:true,allFrames:true,world:"MAIN"}
  ]);
  await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"ISOLATED",files:["bridge.js"],injectImmediately:true});
  await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"MAIN",files:rawMode?["raw-payload.js","capture-main.js"]:["capture-main.js"],injectImmediately:true});
  try{await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"ISOLATED",func:()=>window.__AVIS_RAW_BRIDGE_START__?.()});}catch{}
  try{await sendFrameCommand("START");if(rawMode)await sendFrameCommand("START_RAW");}catch{}
  try{await chrome.tabs.sendMessage(tab.id,{type:"START_CAPTURE"});}catch{}
  say("Capture başladı. Menyuları aç və bölmələrə özün keç.");
 }catch(e){
  try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
  if(sessionStarted){
   try{await sendFrameCommand("STOP");}catch{}
   try{await chrome.runtime.sendMessage({type:"STOP"});}catch{}
   // Preserve any observations made before injection failed for export/inspection.
  }
  say((e.message||String(e))+(sessionStarted?" Yarımçıq sessiya saxlanıldı; ixrac edin və ya silin.":""));
  $("start").disabled=false;
 }
 await refresh();
}
async function stop(){
 if(stopping)return;stopping=true;$("stop").disabled=true;
 try{
  const s=await getState();if(!s?.active)throw Error("Aktiv sessiya tapılmadı.");
  let incomplete=false;
  if(s.rawMode){
   say("Dayandırılır: davam edən sorğular və payload hissələri gözlənilir. Paneli açıq saxlayın…");
   const results=await chrome.scripting.executeScript({target:{tabId:s.tabId,allFrames:true},world:"MAIN",func:async()=>typeof window.__AVIS_RAW_PREPARE_STOP__==="function"?await window.__AVIS_RAW_PREPARE_STOP__(20000):{missing:true}});
   incomplete=!results.length||results.some(x=>x.result?.timedOut||x.result?.missing);
  }
  await sendFrameCommand("STOP");
  await new Promise(resolve=>setTimeout(resolve,150));
  const frames=await chrome.scripting.executeScript({target:{tabId:s.tabId,allFrames:true},world:"ISOLATED",func:async()=>typeof window.__AVIS_RAW_BRIDGE_DRAIN__==="function"?await window.__AVIS_RAW_BRIDGE_DRAIN__(30000):{missing:true}});
  if(!frames.length||frames.some(x=>x.result?.timedOut||x.result?.missing||Object.keys(x.result?.unsentDiagnostics||{}).length))throw Error("Bridge tam boşalmadı və ya frame tapılmadı. Paneli açıq saxlayın və Dayandır düyməsini yenidən basın; sessiya hələ aktivdir.");
  const response=await chrome.runtime.sendMessage({type:"STOP"});if(!response?.ok)throw Error(response?.error||"Sessiyanı dayandırmaq mümkün olmadı.");
  try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
  say(incomplete?"Dayandırıldı, amma bəzi sorğu/payload-lar tamamlanmadı. JSON və çıxarış hesabatındakı drain-timeout qeydlərini yoxlayın.":"Dayandırıldı. İxrac etməzdən əvvəl itki göstəricisini yoxlayın.");
 }catch(e){say(e.message||String(e));}finally{stopping=false;await refresh();}
}
async function snap(){try{await sendFrameCommand("SNAPSHOT");say("Bütün uyğun frame-lərə snapshot sorğusu göndərildi.");}catch(e){say(e.message||String(e));}}
async function verifyCapture(){
 $("verify").disabled=true;$("verifyResult").textContent="Yoxlanılır; bu paneli açıq saxlayın…";
 try{
  const s=await getState();if(!s?.sid||s.active)throw Error("Əvvəl capture-ı dayandırın.");
  const groups=new Map(),starts=new Set(),expected=new Set();let snapshots=0,rawEvents=0,total=0,drainTimeouts=0;
  const directionKey=(frame,id,direction)=>JSON.stringify([frame??null,id,direction]);
  const db=await openDb();
  try{
   await new Promise((resolve,reject)=>{
    const tx=db.transaction("records","readonly"),r=tx.objectStore("records").index("sessionId").openCursor(IDBKeyRange.only(s.sid));
    r.onerror=()=>reject(r.error);tx.onabort=()=>reject(tx.error);
    r.onsuccess=()=>{const cursor=r.result;if(!cursor){resolve();return;}const row=cursor.value,d=row.data||{},frame=row.frameId??null;total++;
     if(d.kind==="dom-snapshot")snapshots++;
     if(d.kind==="raw-network"){
      rawEvents++;if(d.phase==="drain-timeout")drainTimeouts++;
      let ds=[];if(d.phase==="request"&&(d.transport==="fetch"||d.transport==="xhr"||d.transport==="sendBeacon"))ds=["request"];
      if(d.phase==="response"&&(d.transport==="fetch"||d.transport==="xhr"))ds=["response"];
      if(d.phase==="snapshot"&&d.transport==="dom")ds=["dom","dom-state"];
      if(d.phase==="message"&&d.transport==="websocket")ds=[d.direction==="incoming"?"websocket-in":"websocket-out"];
      if(d.phase==="message"&&d.transport==="eventsource")ds=["eventsource-in"];
      if(typeof d.requestId==="string")for(const direction of ds)expected.add(directionKey(frame,d.requestId,direction));
     }
     if(d.kind==="raw-body-start"&&typeof d.requestId==="string")starts.add(directionKey(frame,d.requestId,d.direction));
     if((d.kind==="raw-body-chunk"||d.kind==="raw-body-end")&&typeof d.requestId==="string"){
      const direction=directionKey(frame,d.requestId,d.direction),key=JSON.stringify([direction,d.part]);
      if(!groups.has(key))groups.set(key,{direction,indices:new Set(),duplicates:0,end:null,bytes:0,invalid:0});
      const g=groups.get(key);
      if(d.kind==="raw-body-end")g.end=d;
      else {if(g.indices.has(d.index))g.duplicates++;g.indices.add(d.index);
       if(d.encoding!=="base64"||typeof d.data!=="string"||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(d.data))g.invalid++;
       else g.bytes+=(d.data.length/4)*3-(d.data.endsWith("==")?2:d.data.endsWith("=")?1:0);
      }
     }
     cursor.continue();
    };
   });
  }finally{db.close();}
  let problems=0;const directions=new Set(),ended=new Set();
  for(const g of groups.values()){
   directions.add(g.direction);if(g.end)ended.add(g.direction);
   let bad=!g.end||g.duplicates||g.invalid||g.end?.truncated||g.end?.error||g.end?.unavailable;
   if(g.end?.chunks!=null&&g.end.chunks!==g.indices.size)bad=true;
   for(let i=0;i<g.indices.size;i++)if(!g.indices.has(i)){bad=true;break;}
   if(g.end?.bytesCaptured!=null&&g.end?.part?.type!=="form-data-summary"&&g.end.bytesCaptured!==g.bytes)bad=true;
   if(bad)problems++;
  }
  let missing=0;for(const k of starts)if(!ended.has(k))missing++;for(const k of expected)if(!starts.has(k)&&!directions.has(k))missing++;
  const warning=s.rawMode&&!rawEvents?" XƏBƏRDARLIQ: raw network/snapshot qeydi yoxdur!":"";
  $("verifyResult").textContent=`Qeyd: ${total}; DOM snapshot: ${snapshots}; raw hadisə: ${rawEvents}; problemli hissə: ${problems}; çatışmayan istiqamət: ${missing}; drain timeout: ${drainTimeouts}.${warning} Nəticə tamlığı sübut etmir. Həmçinin asset və bridge xəbərdarlıqlarını, ixracdan sonra extract-payloads index.json faylını yoxlayın.`;
 }catch(e){$("verifyResult").textContent="Yoxlama xətası: "+(e.message||String(e));}finally{await refresh();}
}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=name;a.hidden=true;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);}
async function jsonExport(){try{const s=await getState();if(!s?.sid)throw Error("Capture tapılmadı.");const [session,records,assets]=await Promise.all([one(s.sid),all("records",s.sid),all("assets",s.sid)]);const obj={format:"AVIS_RAW_CAPTURE_V1",exportedAt:new Date().toISOString(),session,records,assets:assets.map(({data:_d,...x})=>x),policy:s.rawMode?{mode:"sensitive-raw",warning:"May include credentials, personal data and documents; inspect before sharing",payloadLimit:"16 MiB per direction; individual chunks may be lost",staticAssets:"in ZIP only"}:{mode:"metadata",requestResponseValues:"omitted; metadata and JSON schema only",formValues:"omitted",cookiesTokens:"omitted",documentBodies:"omitted",staticAssets:"in ZIP only"}};download(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"}),"avis_raw_inventory.json");say("JSON ixrac edildi.");}catch(e){say(e.message||String(e));}}
function crc32(b){let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}function w16(v,p,n){v.setUint16(p,n,true);}function w32(v,p,n){v.setUint32(p,n>>>0,true);}function asBytes(x){return x instanceof Uint8Array?x:new Uint8Array(x||[]);}
function zip(entries){const enc=new TextEncoder(),local=[],central=[];let off=0;const d=new Date(),tm=((d.getHours()&31)<<11)|((d.getMinutes()&63)<<5)|Math.floor(d.getSeconds()/2),dt=(((Math.max(1980,d.getFullYear())-1980)&127)<<9)|(((d.getMonth()+1)&15)<<5)|(d.getDate()&31);for(const e of entries){const name=enc.encode(e.name.replace(/^\/+/,"")),data=asBytes(e.data),crc=crc32(data),lh=new Uint8Array(30+name.length),lv=new DataView(lh.buffer);w32(lv,0,0x04034b50);w16(lv,4,20);w16(lv,6,0x0800);w16(lv,8,0);w16(lv,10,tm);w16(lv,12,dt);w32(lv,14,crc);w32(lv,18,data.length);w32(lv,22,data.length);w16(lv,26,name.length);w16(lv,28,0);lh.set(name,30);local.push(lh,data);const ch=new Uint8Array(46+name.length),cv=new DataView(ch.buffer);w32(cv,0,0x02014b50);w16(cv,4,20);w16(cv,6,20);w16(cv,8,0x0800);w16(cv,10,0);w16(cv,12,tm);w16(cv,14,dt);w32(cv,16,crc);w32(cv,20,data.length);w32(cv,24,data.length);w16(cv,28,name.length);w16(cv,30,0);w16(cv,32,0);w16(cv,34,0);w16(cv,36,0);w32(cv,38,0);w32(cv,42,off);ch.set(name,46);central.push(ch);off+=lh.length+data.length;}const cs=central.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);w32(v,0,0x06054b50);w16(v,4,0);w16(v,6,0);w16(v,8,entries.length);w16(v,10,entries.length);w32(v,12,cs);w32(v,16,off);w16(v,20,0);return new Blob([...local,...central,end],{type:"application/zip"});}
async function zipExport(){try{const s=await getState();if(!s?.sid)throw Error("Capture tapılmadı.");const [session,records,assets]=await Promise.all([one(s.sid),all("records",s.sid),all("assets",s.sid)]);const obj={format:"AVIS_RAW_CAPTURE_V1",exportedAt:new Date().toISOString(),session,records,assets:assets.map(({data:_d,...x})=>x),policy:s.rawMode?{mode:"sensitive-raw",warning:"May include credentials, personal data and documents; inspect before sharing",payloadLimit:"16 MiB per direction; individual chunks may be lost"}:{mode:"metadata",payloadValues:"omitted",formValues:"omitted",cookiesTokens:"omitted",documentBodies:"omitted"}};const entries=[{name:"avis_raw_inventory.json",data:new TextEncoder().encode(JSON.stringify(obj,null,2))},...assets.map(a=>({name:"assets/"+a.filePath,data:asBytes(a.data)}))];download(zip(entries),"avis_raw_capture.zip");say("ZIP ixrac edildi: "+entries.length+" fayl.");}catch(e){say(e.message||String(e));}}
async function clear(){const s=await getState();if(!s?.sid||!confirm("Bu capture session silinsin?"))return;try{try{await sendFrameCommand("STOP");}catch{}await chrome.runtime.sendMessage({type:"STOP"});try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}await erase(s.sid);await chrome.storage.local.remove("capState");say("Məlumatlar silindi.");}catch(e){say(e.message||String(e));}await refresh();}
async function allowOrigin(){
 try{
  const raw=$("extraOrigin").value.trim();if(!raw)throw Error("HTTPS origin daxil et.");
  const u=new URL(raw);if(u.protocol!=="https:"||u.pathname!=="/"||u.search||u.hash||u.port)throw Error("Port-suz dəqiq HTTPS origin yaz: https://api.example.az");
  const origin=u.origin;
  if(!await chrome.permissions.request({origins:[origin+"/*"]}))throw Error("Host icazəsi verilmədi.");
  const r=await chrome.runtime.sendMessage({type:"ADD_ORIGIN",origin});if(!r?.ok)throw Error(r?.error||"Origin sessiyaya əlavə olunmadı.");
  $("extraOrigin").value="";say("İcazə əlavə edildi: "+origin+". İndi həmin hostdan gələn resursları yenidən aç/yüklə.");
 }catch(e){say(e.message||String(e));}
 await refresh();
}
$("start").addEventListener("click",start);$("stop").addEventListener("click",stop);$("snapshot").addEventListener("click",snap);$("verify").addEventListener("click",verifyCapture);$("json").addEventListener("click",jsonExport);$("zip").addEventListener("click",zipExport);$("clear").addEventListener("click",clear);$("allowOrigin").addEventListener("click",allowOrigin);refresh();setInterval(refresh,1600);
