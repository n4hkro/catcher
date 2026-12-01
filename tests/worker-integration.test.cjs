"use strict";
// Optional integration test: worker code + fake IndexedDB and Chrome APIs, not Chrome's MV3 runtime.
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path"),vm=require("node:vm");
const fake=process.env.FAKE_INDEXEDDB;
test("worker preserves queued network event and diagnostics through stop",{skip:!fake,timeout:10000},async()=>{
 const {IDBFactory}=require(fake),listeners={},values={};
 const runtime={getURL:()=>"chrome-extension://abcdefghijklmnop/",onMessage:{addListener(){}},onStartup:{addListener(){}}};
 const webRequest={};for(const name of ["onBeforeRequest","onBeforeSendHeaders","onHeadersReceived","onCompleted","onErrorOccurred"])webRequest[name]={addListener:fn=>{listeners[name]=fn;}};
 const storage={get:async k=>({[k]:values[k]}),set:async data=>Object.assign(values,data)};
 const chrome={runtime,webRequest,storage:{local:storage},permissions:{contains:async()=>true},scripting:{unregisterContentScripts:async()=>{}}};
 const context={chrome,indexedDB:new IDBFactory(),URL,Set,Map,WeakMap,Promise,JSON,Date,TextEncoder,TextDecoder,ArrayBuffer,Uint8Array,AbortController,crypto:require("node:crypto").webcrypto,btoa,setTimeout,clearTimeout,fetch:async url=>url.endsWith(".map")?new Response('{"version":3}',{headers:{"content-type":"application/json"}}):new Response('console.log(1);\n//# sourceMappingURL=app.js.map',{headers:{"content-type":"application/javascript"}})};
 vm.runInNewContext(await fs.readFile(path.resolve(__dirname,"../worker.js"),"utf8"),context);
 const admin={url:"chrome-extension://abcdefghijklmnop/popup.html"},frame={url:"https://example.test/app",tab:{id:9},frameId:0};
 const started=await context.handle({type:"START",origin:"https://example.test",tabId:9,rawMode:true},admin);assert.equal(started.ok,true);
 assert.equal((await context.handle({type:"STATE"},frame)).captureFrame,true);
 assert.equal((await context.handle({type:"RECORD",data:{kind:"raw-body-start",requestId:"r",direction:"response"}},frame)).ok,true);
 await context.handle({type:"DIAGNOSTICS",counts:{bridge_queue_overflow:2}},frame);
 await context.handle({type:"ASSETS",urls:["https://example.test/app.js"]},frame);
 listeners.onBeforeRequest({url:"https://example.test/api/a?x=1",method:"GET",type:"xmlhttprequest",tabId:9,frameId:0,requestId:"n",timeStamp:Date.now()});
 listeners.onBeforeSendHeaders({url:"https://example.test/api/a?x=1",method:"GET",type:"xmlhttprequest",tabId:9,frameId:0,requestId:"n",timeStamp:Date.now(),requestHeaders:[{name:"Authorization",value:"sensitive-test"}]});
 const stopped=await context.handle({type:"STOP"},admin);assert.equal(stopped.ok,true);assert.equal(stopped.state.active,false);assert.equal(stopped.state.diagnostics.bridge_queue_overflow,2);
 const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
 const db=await context.openDb(),records=await req(db.transaction("records","readonly").objectStore("records").index("sessionId").getAll(started.state.sid));
 const session=await req(db.transaction("sessions","readonly").objectStore("sessions").get(started.state.sid));
 const assets=await req(db.transaction("assets","readonly").objectStore("assets").index("sessionId").getAll(started.state.sid));db.close();
 assert(records.some(r=>r.data.kind==="raw-body-start"));assert(records.some(r=>r.data.kind==="browser-network-event"));
 assert(records.some(r=>r.data.rawRequestHeaders?.[0]?.value==="sensitive-test"));
 assert.equal(assets.length,2);assert.equal(session.assetOutcomes.saved,2);assert.equal(session.diagnostics.bridge_queue_overflow,2);
});
