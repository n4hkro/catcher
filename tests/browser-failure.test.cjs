"use strict";
// Optional Chromium smoke test with mocked extension APIs; intentionally rejects a chunk.
const {test}=require("node:test"),assert=require("node:assert/strict"),http=require("node:http"),path=require("node:path");
const pw=process.env.PLAYWRIGHT_CORE,executablePath=process.env.CHROMIUM_EXECUTABLE;
test("bridge rejection is reported and payload is marked incomplete",{skip:!pw||!executablePath,timeout:30000},async t=>{
 const {chromium}=require(pw),server=http.createServer((req,res)=>{res.end(req.url==="/api"?"sensitive example payload":"<html><body>fixture</body></html>");});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));t.after(()=>new Promise(r=>server.close(r)));
 const browser=await chromium.launch({executablePath,headless:true,args:["--no-sandbox"]});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.evaluate(()=>{window.__records=[];window.__issues={};let rejected=false;window.chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{
  if(m.type==="STATE")return {captureFrame:true};
  if(m.type==="RECORD"){if(m.data.kind==="raw-body-chunk"&&!rejected){rejected=true;return {limit:"records"};}window.__records.push(m.data);return {ok:true};}
  if(m.type==="DIAGNOSTICS"){for(const [k,v] of Object.entries(m.counts))window.__issues[k]=(window.__issues[k]||0)+v;return {ok:true};}
  return {ok:true};
 }}};});
 for(const name of ["bridge.js","raw-payload.js"])await page.addScriptTag({path:path.resolve(__dirname,"..",name)});
 const result=await page.evaluate(async()=>{
  const response=await fetch("/api");await response.text();
  const raw=await window.__AVIS_RAW_PREPARE_STOP__(5000);const bridge=await window.__AVIS_RAW_BRIDGE_DRAIN__(5000);
  return {raw,bridge,records:window.__records,issues:window.__issues};
 });
 assert.equal(result.raw.timedOut,false);assert.equal(result.bridge.timedOut,false);assert.equal(result.issues.record_limit,1);
 const end=result.records.find(r=>r.kind==="raw-body-end"&&r.direction==="response");assert(end);assert.equal(end.truncated,true);assert.match(end.error,/records/);
});
