"use strict";
// Optional synthetic browser test: real IndexedDB, mocked Chrome APIs, no AVIS/extension runtime.
const {test}=require("node:test"),assert=require("node:assert/strict"),http=require("node:http"),fs=require("node:fs/promises"),path=require("node:path");
const pw=process.env.PLAYWRIGHT_CORE,executablePath=process.env.CHROMIUM_EXECUTABLE;
test("popup verification detects a missing response and a truncated part",{skip:!pw||!executablePath,timeout:30000},async t=>{
 const {chromium}=require(pw), server=http.createServer((req,res)=>{res.end("<html><body>fixture</body></html>");});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));t.after(()=>new Promise(r=>server.close(r)));
 const browser=await chromium.launch({executablePath,headless:true,args:["--no-sandbox"]});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);
 const markup=await fs.readFile(path.resolve(__dirname,"../popup.html"),"utf8");
 await page.setContent(markup.replace('<script src="popup.js"></script>',""));
 await page.evaluate(async()=>{
  window.chrome={runtime:{sendMessage:async()=>({state:{sid:"test",active:false,origin:"https://example.test",rawMode:true,diagnostics:{},allowedOrigins:[]}})},storage:{local:{get:async()=>({})}}};
  await new Promise((resolve,reject)=>{
   const r=indexedDB.open("avis_raw_capture",1);
   r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore("sessions",{keyPath:"id"});for(const name of ["records","assets"]){const s=d.createObjectStore(name,{keyPath:"id",...(name==="records"?{autoIncrement:true}:{})});s.createIndex("sessionId","sessionId");}};
   r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction("records","readwrite"),s=tx.objectStore("records");
    for(const data of [
     {kind:"raw-network",transport:"fetch",phase:"response",requestId:"missing"},
     {kind:"raw-body-start",requestId:"bad",direction:"response"},
     {kind:"raw-body-end",requestId:"bad",direction:"response",part:{type:"text"},chunks:1,bytesCaptured:3,truncated:true}
    ])s.add({sessionId:"test",frameId:0,data});
    tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
   };
  });
 });
 await page.addScriptTag({path:path.resolve(__dirname,"../popup.js")});
 await page.waitForFunction(()=>!document.getElementById("verify").disabled);
 await page.click("#verify");
 await page.waitForFunction(()=>document.getElementById("verifyResult").textContent.includes("problemli hissə"));
 const text=await page.textContent("#verifyResult");assert.match(text,/problemli hissə: 1/);assert.match(text,/çatışmayan istiqamət: 1/);
});
