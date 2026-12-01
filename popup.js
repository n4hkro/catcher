"use strict";
const IDS=["avis-raw-main","avis-raw-bridge"],DB="avis_raw_capture",V=1,$=id=>document.getElementById(id);
function say(m){$("status").textContent=m;}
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
 $("stop").disabled=!s?.active;
 $("snapshot").disabled=!s?.active;
 $("json").disabled=!s?.sid;
 $("zip").disabled=!s?.sid;
 $("clear").disabled=!s?.sid||Boolean(s?.active);
 say(s?.active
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
  if(!await chrome.permissions.request({origins:[origin+"/*"]}))throw Error("Origin icazəsi verilmədi.");
  const r=await chrome.runtime.sendMessage({type:"START",origin,tabId:tab.id});
  if(!r?.ok)throw Error(r?.error||"Başlama xətası.");
  sessionStarted=true;
  try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
  await chrome.scripting.registerContentScripts([
   {id:IDS[0],matches:[origin+"/*"],js:["capture-main.js"],runAt:"document_start",persistAcrossSessions:true,allFrames:true,world:"MAIN"},
   {id:IDS[1],matches:[origin+"/*"],js:["bridge.js"],runAt:"document_start",persistAcrossSessions:true,allFrames:true,world:"ISOLATED"}
  ]);
  await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"MAIN",files:["capture-main.js"],injectImmediately:true});
  await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"ISOLATED",files:["bridge.js"],injectImmediately:true});
  try{await sendFrameCommand("START");}catch{}
  try{await chrome.tabs.sendMessage(tab.id,{type:"START_CAPTURE"});}catch{}
  say("Capture başladı. Menyuları aç və bölmələrə özün keç.");
 }catch(e){
  try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}
  if(sessionStarted){
   try{await chrome.runtime.sendMessage({type:"STOP"});}catch{}
   try{
    const current=await getState();
    if(current?.sid){await erase(current.sid);await chrome.storage.local.remove("capState");}
   }catch{}
  }
  say(e.message||String(e));
  $("start").disabled=false;
 }
 await refresh();
}
async function stop(){try{try{await sendFrameCommand("STOP");}catch{}await chrome.runtime.sendMessage({type:"STOP"});try{await chrome.scripting.unregisterContentScripts({ids:IDS});}catch{}say("Capture dayandırıldı — bütün uyğun frame-lərə STOP göndərildi.");}catch(e){say(e.message||String(e));}await refresh();}
async function snap(){try{await sendFrameCommand("SNAPSHOT");say("Bütün uyğun frame-lərə snapshot sorğusu göndərildi.");}catch(e){say(e.message||String(e));}}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=name;a.hidden=true;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);}
async function jsonExport(){try{const s=await getState();if(!s?.sid)throw Error("Capture tapılmadı.");const [session,records,assets]=await Promise.all([one(s.sid),all("records",s.sid),all("assets",s.sid)]);const obj={format:"AVIS_RAW_CAPTURE_V1",exportedAt:new Date().toISOString(),session,records,assets:assets.map(({data:_d,...x})=>x),policy:{requestResponseValues:"omitted; metadata and JSON schema only",formValues:"omitted",cookiesTokens:"omitted",documentBodies:"omitted",staticAssets:"in ZIP only"}};download(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"}),"avis_raw_inventory.json");say("JSON ixrac edildi.");}catch(e){say(e.message||String(e));}}
function crc32(b){let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}function w16(v,p,n){v.setUint16(p,n,true);}function w32(v,p,n){v.setUint32(p,n>>>0,true);}function asBytes(x){return x instanceof Uint8Array?x:new Uint8Array(x||[]);}
function zip(entries){const enc=new TextEncoder(),local=[],central=[];let off=0;const d=new Date(),tm=((d.getHours()&31)<<11)|((d.getMinutes()&63)<<5)|Math.floor(d.getSeconds()/2),dt=(((Math.max(1980,d.getFullYear())-1980)&127)<<9)|(((d.getMonth()+1)&15)<<5)|(d.getDate()&31);for(const e of entries){const name=enc.encode(e.name.replace(/^\/+/,"")),data=asBytes(e.data),crc=crc32(data),lh=new Uint8Array(30+name.length),lv=new DataView(lh.buffer);w32(lv,0,0x04034b50);w16(lv,4,20);w16(lv,6,0x0800);w16(lv,8,0);w16(lv,10,tm);w16(lv,12,dt);w32(lv,14,crc);w32(lv,18,data.length);w32(lv,22,data.length);w16(lv,26,name.length);w16(lv,28,0);lh.set(name,30);local.push(lh,data);const ch=new Uint8Array(46+name.length),cv=new DataView(ch.buffer);w32(cv,0,0x02014b50);w16(cv,4,20);w16(cv,6,20);w16(cv,8,0x0800);w16(cv,10,0);w16(cv,12,tm);w16(cv,14,dt);w32(cv,16,crc);w32(cv,20,data.length);w32(cv,24,data.length);w16(cv,28,name.length);w16(cv,30,0);w16(cv,32,0);w16(cv,34,0);w16(cv,36,0);w32(cv,38,0);w32(cv,42,off);ch.set(name,46);central.push(ch);off+=lh.length+data.length;}const cs=central.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);w32(v,0,0x06054b50);w16(v,4,0);w16(v,6,0);w16(v,8,entries.length);w16(v,10,entries.length);w32(v,12,cs);w32(v,16,off);w16(v,20,0);return new Blob([...local,...central,end],{type:"application/zip"});}
async function zipExport(){try{const s=await getState();if(!s?.sid)throw Error("Capture tapılmadı.");const [session,records,assets]=await Promise.all([one(s.sid),all("records",s.sid),all("assets",s.sid)]);const obj={format:"AVIS_RAW_CAPTURE_V1",exportedAt:new Date().toISOString(),session,records,assets:assets.map(({data:_d,...x})=>x),policy:{payloadValues:"omitted",formValues:"omitted",cookiesTokens:"omitted",documentBodies:"omitted"}};const entries=[{name:"avis_raw_inventory.json",data:new TextEncoder().encode(JSON.stringify(obj,null,2))},...assets.map(a=>({name:"assets/"+a.filePath,data:asBytes(a.data)}))];download(zip(entries),"avis_raw_capture.zip");say("ZIP ixrac edildi: "+entries.length+" fayl.");}catch(e){say(e.message||String(e));}}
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
$("start").addEventListener("click",start);$("stop").addEventListener("click",stop);$("snapshot").addEventListener("click",snap);$("json").addEventListener("click",jsonExport);$("zip").addEventListener("click",zipExport);$("clear").addEventListener("click",clear);$("allowOrigin").addEventListener("click",allowOrigin);refresh();setInterval(refresh,1600);
