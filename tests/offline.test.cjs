"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const vm = require("node:vm");
const base = path.resolve(__dirname, "..");
function installAckMock(ctx, listeners, events) {
  ctx.postMessage=m=>{if(m.record)events.push(m.record);if(m.ackId)queueMicrotask(()=>{ctx.__ack=m.ackId;ctx.__captureListener=listeners.message[0];vm.runInNewContext('window.__captureListener({source:window,data:{channel:"__AVIS_RAW_CAPTURE_V1__",kind:"ack",ackId:window.__ack,ok:true}})',ctx);});};
}


test("asset clues: no code execution, redaction, source map and traversal handling", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "avis-assets-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const assets = path.join(dir, "assets"); await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, "a.js"), `throw Error('must not run'); const a='/api/tasks/123456789?token=secret'; const b='/member/tasks';`);
  await fs.writeFile(path.join(assets, "a.map"), JSON.stringify({sources:["src/client.js"],sourcesContent:["const x = '/api/fromMap';"]}));
  await fs.writeFile(path.join(dir, "secret.js"), "'/api/escape'");
  const inventory = path.join(dir,"inventory.json"), out = path.join(dir,"clues.json");
  await fs.writeFile(inventory, JSON.stringify({assets:[{filePath:"a.js",mime:"application/javascript"},{filePath:"a.map",mime:"application/json"},{filePath:"../secret.js",mime:"application/javascript"}]}));
  execFileSync(process.execPath,[path.join(base,"analyze-assets.cjs"),inventory,assets,out]);
  const result = JSON.parse(await fs.readFile(out));
  assert.equal(result.filesRead,2); assert.equal(result.skipped.length,1);
  assert(result.clues.some(c=>c.value==="/api/tasks/{number}"));
  assert(result.clues.some(c=>c.value==="/api/fromMap" && c.evidence.some(e=>e.sourceMapSource==="src/client.js")));
  assert(!JSON.stringify(result).includes("token=secret"));
  assert(!result.clues.some(c=>c.value==="/api/escape"));
});

test("normalizer temporal correlation sorts by parsed time, not date string", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "avis-normalize-"));
  t.after(() => fs.rm(dir, { recursive:true, force:true }));
  const input=path.join(dir,"input.json"), out=path.join(dir,"out");
  const records=[
    {id:1,time:"2026-01-01T00:00:01.000Z",data:{kind:"user-interaction",event:"click"}},
    {id:2,time:"2025-12-31T19:00:02-05:00",data:{kind:"network",transport:"fetch",request:{method:"GET",url:{origin:"https://example.test",path:"/api/x"}}}},
    {id:3,time:"2026-01-01T00:00:03.000Z",data:{kind:"dom-snapshot",page:{origin:"https://example.test",path:"/"},dom:{nodes:[]}}}
  ];
  await fs.writeFile(input,JSON.stringify({records,assets:[]}));
  execFileSync(process.execPath,[path.join(base,"analyze-export.cjs"),input,out]);
  const result=JSON.parse(await fs.readFile(path.join(out,"interactions.json")));
  assert.deepEqual(result.interactions[0].correlation.laterNetworkRecords,["2"]);
  assert.deepEqual(result.interactions[0].correlation.laterSnapshots,["3"]);
});

test("page hook preserves native socket constructors and bounds large snapshots", async () => {
  const code = await fs.readFile(path.join(base,"capture-main.js"),"utf8");
  const listeners={}, emitted=[];
  class NativeSocket { static OPEN=1; constructor(...args){this.args=args;} }
  class XHR { open(){} send(){} setRequestHeader(){} }
  const el={tagName:"DIV",attributes:[{name:"class",value:"x".repeat(600)}],parentElement:null,shadowRoot:null,
    getBoundingClientRect:()=>({width:1,height:1}),getAttribute:()=>null,hasAttribute:()=>false,closest:()=>null,getRootNode:()=>({})};
  const elements=Array.from({length:4000},()=>({...el}));
  const storage={length:0,key:()=>null};
  const ctx={URL,URLSearchParams,TextDecoder,Blob,FormData,Headers,Request,ArrayBuffer,Set,Map,WeakMap,Proxy,Reflect,Date,JSON,Math,
    setTimeout,clearTimeout,innerWidth:100,innerHeight:100,devicePixelRatio:1,location:{href:"https://example.test/",origin:"https://example.test",pathname:"/"},
    navigator:{userAgent:"test",language:"en",platform:"test"},localStorage:storage,sessionStorage:storage,indexedDB:{},
    document:{documentElement:{},readyState:"complete",title:"Test",scripts:[],querySelectorAll:q=>q==="*"?elements:[],addEventListener(){}},
    performance:{now:()=>1,getEntriesByType:()=>[],setResourceTimingBufferSize(){}},getComputedStyle:()=>({display:"block",visibility:"visible"}),
    MutationObserver:class {observe(){} disconnect(){}},XMLHttpRequest:XHR,WebSocket:NativeSocket,EventSource:NativeSocket,
    history:{pushState(){},replaceState(){}},addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn);},
    postMessage:m=>{emitted.push(m);},fetch:()=>Promise.resolve({}),HTMLSelectElement:class {},HTMLFormElement:class {}};
  ctx.window=ctx;
  vm.runInNewContext(code,ctx);
  assert.equal(ctx.WebSocket.OPEN,1);
  const socket=new ctx.WebSocket("wss://example.test"); assert.equal(socket.args.length,1);
  class Sub extends ctx.WebSocket {} assert(new Sub("wss://example.test") instanceof Sub);
  // Ask for an immediate snapshot; beginning scheduled a delayed initial snapshot.
  listeners.message[0]({source:ctx,data:{channel:"__AVIS_RAW_CAPTURE_V1__",command:"SNAPSHOT"}});
  await new Promise(resolve=>setTimeout(resolve,700));
  const record=emitted.find(m=>m.record?.kind==="dom-snapshot")?.record;
  assert(record); assert(record.dom.truncated); assert.equal(record.dom.truncationReason,"record-size-budget");
  assert(JSON.stringify(record).length<=1800000);
});

test("raw fetch records actual bodies and headers without modifying the response", async () => {
  const code=await fs.readFile(path.join(base,"raw-payload.js"),"utf8"), events=[], listeners={};
  let fetchCalls=0;
  class XHR {open(){} setRequestHeader(){} send(){} addEventListener(){}}
  const ctx={URL,URLSearchParams,Request,Response,Headers,Blob,FormData,TextEncoder,ArrayBuffer,Uint8Array,crypto:require("node:crypto").webcrypto,btoa,Date,Math,JSON,
    location:{href:"https://example.test/page"},XMLHttpRequest:XHR,
    document:{readyState:"loading",addEventListener(){},documentElement:null},
    addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),
    postMessage:m=>events.push(m.record),setTimeout,clearTimeout,
    fetch:()=>{fetchCalls++;return Promise.resolve(new Response('{"status":"OPEN"}',{headers:{"content-type":"application/json"}}));}};
  ctx.window=ctx; installAckMock(ctx,listeners,events); vm.runInNewContext(code,ctx);
  const response=await ctx.fetch("/api/tasks?x=1",{method:"POST",headers:{"X-Token":"secret"},body:'{"page":1}'});
  assert.equal(await response.text(),'{"status":"OPEN"}');
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(fetchCalls,1);
  const req=events.find(e=>e?.kind==="raw-network"&&e.phase==="request");
  assert.equal(req.url,"https://example.test/api/tasks?x=1");
  assert(req.headers.some(h=>h[0]==="x-token"&&h[1]==="secret"));
  const decode=dir=>Buffer.concat(events.filter(e=>e?.kind==="raw-body-chunk"&&e.direction===dir).sort((a,b)=>a.index-b.index).map(e=>Buffer.from(e.data,"base64"))).toString();
  assert.equal(decode("request"),'{"page":1}'); assert.equal(decode("response"),'{"status":"OPEN"}');
  assert(events.some(e=>e?.kind==="raw-body-end"&&e.direction==="response"&&!e.truncated));
});

test("payload extractor reconstructs chunks and flags missing data", async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"avis-raw-")); t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const part={type:"text"}, input=path.join(dir,"input.json"), out=path.join(dir,"out");
  const records=[{frameId:0,data:{kind:"raw-body-chunk",requestId:"one",direction:"response",part,index:0,encoding:"base64",data:Buffer.from("hello").toString("base64")}},{frameId:0,data:{kind:"raw-body-end",requestId:"one",direction:"response",part,chunks:1,bytesCaptured:5,truncated:false}},{frameId:0,data:{kind:"raw-body-chunk",requestId:"two",direction:"response",part,index:1,encoding:"base64",data:Buffer.from("missing").toString("base64")}}];
  await fs.writeFile(input,JSON.stringify({records}));
  execFileSync(process.execPath,[path.join(base,"extract-payloads.cjs"),input,out]);
  const result=JSON.parse(await fs.readFile(path.join(out,"index.json")));
  const good=result.parts.find(p=>p.requestId==="one"),bad=result.parts.find(p=>p.requestId==="two");
  assert.equal(await fs.readFile(path.join(out,good.file),"utf8"),"hello"); assert.deepEqual(good.problems,[]); assert(bad.problems.length>=2);
});

test("raw mode records WebSocket messages without opening an extra connection", async () => {
  const code=await fs.readFile(path.join(base,"raw-payload.js"),"utf8"),events=[],listeners={};
  let instances=0;
  class Socket { static OPEN=1; constructor(url){instances++;this.url=url;this.handlers={};} addEventListener(k,f){this.handlers[k]=f;} send(v){this.sent=v;} }
  class XHR {open(){} setRequestHeader(){} send(){} addEventListener(){}}
  const ctx={URL,URLSearchParams,Request,Headers,Blob,FormData,TextEncoder,ArrayBuffer,Uint8Array,crypto:require("node:crypto").webcrypto,btoa,Date,Math,JSON,WebSocket:Socket,
    location:{href:"https://example.test/"},XMLHttpRequest:XHR,document:{readyState:"loading",addEventListener(){},documentElement:null},addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),postMessage:m=>events.push(m.record),setTimeout,clearTimeout};
  ctx.window=ctx;installAckMock(ctx,listeners,events);vm.runInNewContext(code,ctx);
  const s=new ctx.WebSocket("wss://example.test/ws");assert.equal(ctx.WebSocket.OPEN,1);s.send("out");s.handlers.message({data:"in"});
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(instances,1);assert.equal(s.sent,"out");
  assert(events.some(e=>e?.kind==="raw-network"&&e.direction==="incoming"));
  assert(events.some(e=>e?.kind==="raw-body-chunk"&&e.direction==="websocket-out"&&Buffer.from(e.data,"base64").toString()==="out"));
});

test("worker rejects raw records when session is metadata-only", async () => {
  const code=await fs.readFile(path.join(base,"worker.js"),"utf8");
  const ctx={URL,Set,Map,Promise,JSON,Date,TextEncoder,TextDecoder,ArrayBuffer,Uint8Array,crypto:require("node:crypto").webcrypto,
    chrome:{storage:{local:{get:async()=>({capState:{active:true,rawMode:false,tabId:5,origin:"https://example.test"}})}},runtime:{onMessage:{addListener(){}},onStartup:{addListener(){}}},webRequest:null}};
  vm.runInNewContext(code,ctx);
  const result=await ctx.record({kind:"raw-network",secret:"test"},{tab:{id:5},url:"https://example.test/"});
  assert.equal(result.reason,"raw-mode-disabled");
});

test("raw manual snapshot contains DOM, form state and accessible storage", async () => {
  const code=await fs.readFile(path.join(base,"raw-payload.js"),"utf8"),events=[],listeners={};
  class XHR {open(){} setRequestHeader(){} send(){} addEventListener(){}}
  const field={tagName:"INPUT",type:"text",name:"status",id:"x",value:"OPEN",checked:false};
  const storage={length:1,key:()=>"key",getItem:()=>"sensitive"};
  const ctx={URL,URLSearchParams,Request,Headers,Blob,FormData,TextEncoder,ArrayBuffer,Uint8Array,crypto:require("node:crypto").webcrypto,btoa,Date,Math,JSON,
    location:{href:"https://example.test/?q=1"},XMLHttpRequest:XHR,localStorage:storage,sessionStorage:storage,
    document:{readyState:"loading",addEventListener(){},documentElement:{outerHTML:"<html><body>inline</body></html>"},querySelectorAll:()=>[field],cookie:"token=secret"},
    addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),postMessage:m=>events.push(m.record),setTimeout,clearTimeout};
  ctx.window=ctx;installAckMock(ctx,listeners,events);vm.runInNewContext(code,ctx);
  // Use the actual realm's window object for the source equality check.
  vm.runInNewContext('window.postTest = e => window.__listener(e)',ctx);
  ctx.__listener=listeners.message[0];
  vm.runInNewContext('window.postTest({source:window,data:{channel:"__AVIS_RAW_CAPTURE_V1__",command:"SNAPSHOT"}})',ctx);
  await new Promise(resolve=>setTimeout(resolve,40));
  const decode=dir=>Buffer.concat(events.filter(e=>e?.kind==="raw-body-chunk"&&e.direction===dir).sort((a,b)=>a.index-b.index).map(e=>Buffer.from(e.data,"base64"))).toString();
  assert(decode("dom").includes("inline"));
  const state=JSON.parse(decode("dom-state"));assert.equal(state.fields[0].value,"OPEN");assert.equal(state.localStorage[0][1],"sensitive");assert.equal(state.documentCookie,"token=secret");
});

test("failed chunk acknowledgement is marked as truncated rather than silently complete", async () => {
  const code=await fs.readFile(path.join(base,"raw-payload.js"),"utf8"),events=[],listeners={};
  class XHR {open(){} setRequestHeader(){} send(){} addEventListener(){}}
  const ctx={URL,URLSearchParams,Request,Response,Headers,Blob,FormData,TextEncoder,ArrayBuffer,Uint8Array,crypto:require("node:crypto").webcrypto,btoa,Date,Math,JSON,
    location:{href:"https://example.test/"},XMLHttpRequest:XHR,document:{readyState:"loading",addEventListener(){},documentElement:null},
    addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),setTimeout,clearTimeout,fetch:()=>Promise.resolve(new Response("payload"))};
  ctx.window=ctx;ctx.postMessage=m=>{if(m.record)events.push(m.record);if(m.ackId)queueMicrotask(()=>{ctx.__ack=m.ackId;ctx.__listener=listeners.message[0];vm.runInNewContext('window.__listener({source:window,data:{channel:"__AVIS_RAW_CAPTURE_V1__",kind:"ack",ackId:window.__ack,ok:false,reason:"record-limit"}})',ctx);});};
  vm.runInNewContext(code,ctx);await ctx.fetch("/api");await new Promise(resolve=>setTimeout(resolve,50));
  const end=events.find(e=>e.kind==="raw-body-end"&&e.direction==="response");
  assert(end);assert.equal(end.truncated,true);assert.match(end.error,/record-limit/);assert.equal(end.chunks,0);
});

test("payload extractor reports entirely missing bodies and starts without ends", async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"avis-missing-"));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const input=path.join(dir,"input.json"),out=path.join(dir,"out");
  const records=[{frameId:0,data:{kind:"raw-network",requestId:"a",phase:"response",transport:"fetch"}},{frameId:0,data:{kind:"raw-body-start",requestId:"b",direction:"response"}}];
  await fs.writeFile(input,JSON.stringify({records}));execFileSync(process.execPath,[path.join(base,"extract-payloads.cjs"),input,out]);
  const result=JSON.parse(await fs.readFile(path.join(out,"index.json")));assert.equal(result.missing.length,2);
});
