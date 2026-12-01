"use strict";
// Optional synthetic Chromium smoke test. This is NOT an extension-runtime or AVIS test.
// Set PLAYWRIGHT_CORE and CHROMIUM_EXECUTABLE to locally installed paths.
const {test}=require("node:test"),assert=require("node:assert/strict"),http=require("node:http"),path=require("node:path");
const pw=process.env.PLAYWRIGHT_CORE,executablePath=process.env.CHROMIUM_EXECUTABLE;
test("synthetic browser: bridge acknowledges large Fetch/XHR chunks and drains",{skip:!pw||!executablePath,timeout:30000},async t=>{
 const {chromium}=require(pw), body=JSON.stringify({status:"OPEN",payload:"x".repeat(1500000)});
 const server=http.createServer((req,res)=>{
  if(req.url.startsWith("/api")){res.setHeader("Content-Type","application/json");res.end(body);}
  else {res.setHeader("Content-Type","text/html");res.end('<!doctype html><html><body><button>Open</button><input value="demo"></body></html>');}
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const browser=await chromium.launch({executablePath,headless:true,args:["--no-sandbox"]});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.evaluate(()=>{
   window.__testRecords=[];window.__diagnostics={};window.__assetBatches=[];
   window.chrome={runtime:{onMessage:{addListener(){}},sendMessage:async message=>{
    if(message.type==="STATE")return {captureFrame:true,state:{active:true,rawMode:true}};
    if(message.type==="RECORD"){await new Promise(r=>setTimeout(r,2));window.__testRecords.push(message.data);return {ok:true};}
    if(message.type==="DIAGNOSTICS"){Object.assign(window.__diagnostics,message.counts);return {ok:true};}
    if(message.type==="ASSETS"){window.__assetBatches.push(message.urls);return {ok:true};}return {ok:true};
   }}};
 });
 const base=path.resolve(__dirname,"..");
 await page.addScriptTag({path:path.join(base,"bridge.js")});
 await page.addScriptTag({path:path.join(base,"raw-payload.js")});
 await page.addScriptTag({path:path.join(base,"capture-main.js")});
 const result=await page.evaluate(async()=>{
  const r=await fetch("/api?test=1",{method:"POST",headers:{"content-type":"application/json"},body:'{"page":1}'});
  const text=await r.text();
  const form=new FormData();form.append("status","OPEN");form.append("file",new Blob(["sample file"],{type:"text/plain"}),"example.txt");
  await (await fetch("/api?upload=1",{method:"POST",body:form})).text();
  const xhr=await new Promise((resolve,reject)=>{const x=new XMLHttpRequest();x.open("GET","/api?xhr=1");x.onload=()=>resolve(x.responseText.length);x.onerror=reject;x.send();});
  window.postMessage({channel:"__AVIS_RAW_CAPTURE_V1__",kind:"assets",urls:Array.from({length:205},(_,i)=>`https://cdn.example.test/a${i}.js`)},"*");
  window.postMessage({channel:"__AVIS_RAW_CAPTURE_V1__",command:"SNAPSHOT"},"*");
  await new Promise(r=>setTimeout(r,200));
  window.postMessage({channel:"__AVIS_RAW_CAPTURE_V1__",command:"SNAPSHOT"},"*");
  await new Promise(r=>setTimeout(r,200));
  const rawDrain=await window.__AVIS_RAW_PREPARE_STOP__(10000);
  window.postMessage({channel:"__AVIS_RAW_CAPTURE_V1__",command:"STOP"},"*");
  await new Promise(r=>setTimeout(r,150));
  const bridgeDrain=await window.__AVIS_RAW_BRIDGE_DRAIN__(10000);
  return {textLength:text.length,xhrLength:xhr,rawDrain,bridgeDrain,records:window.__testRecords,diagnostics:window.__diagnostics,assetBatches:window.__assetBatches};
 });
 assert.equal(result.textLength,body.length);assert.equal(result.xhrLength,body.length);
 assert.equal(result.rawDrain.timedOut,false);assert.equal(result.bridgeDrain.timedOut,false);
 const requests=result.records.filter(r=>r.kind==="raw-network"&&r.phase==="response"&&["fetch","xhr"].includes(r.transport));
 assert.equal(requests.length,3);
 const upload=result.records.find(r=>r.kind==="raw-network"&&r.phase==="request"&&r.url?.includes("upload=1"));
 assert(upload);const parts=result.records.filter(r=>r.kind==="raw-body-chunk"&&r.requestId===upload.requestId&&r.direction==="request");
 assert.equal(Buffer.concat(parts.filter(r=>r.part.type==="form-field").map(r=>Buffer.from(r.data,"base64"))).toString(),"OPEN");
 assert.equal(Buffer.concat(parts.filter(r=>r.part.type==="form-file").map(r=>Buffer.from(r.data,"base64"))).toString(),"sample file");
 assert(parts.some(r=>r.part.fileName==="example.txt"));
 for(const request of requests){
   const chunks=result.records.filter(r=>r.kind==="raw-body-chunk"&&r.requestId===request.requestId&&r.direction==="response").sort((a,b)=>a.index-b.index);
   assert.equal(Buffer.concat(chunks.map(c=>Buffer.from(c.data,"base64"))).toString(),body);
   const end=result.records.find(r=>r.kind==="raw-body-end"&&r.requestId===request.requestId&&r.direction==="response");
   assert(end);assert.equal(end.truncated,false);assert.equal(end.chunks,chunks.length);
 }
 assert(result.records.some(r=>r.kind==="raw-body-end"&&r.direction==="dom-state"));
 assert(result.records.filter(r=>r.kind==="dom-snapshot"&&r.reason==="manual-snapshot").length>=2);
 assert.deepEqual(result.diagnostics,{});
 assert.deepEqual(result.assetBatches.map(b=>b.length).sort((a,b)=>a-b),[5,100,100]);
});
