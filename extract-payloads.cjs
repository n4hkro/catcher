#!/usr/bin/env node
"use strict";
// Local reconstruction of captured chunks. Output is unredacted and sensitive.
const fs=require("node:fs/promises"),path=require("node:path"),crypto=require("node:crypto");
const [input,output]=process.argv.slice(2);
if(!input||!output){console.error("Usage: node extract-payloads.cjs avis_raw_inventory.json NEW_EMPTY_OUTPUT_DIR");process.exit(2);}
(async()=>{
 const inventory=JSON.parse(await fs.readFile(input,"utf8"));
 if(!Array.isArray(inventory.records))throw Error("records[] missing");
 await fs.mkdir(output,{recursive:true});
 if((await fs.readdir(output)).length)throw Error("Output directory must be empty; refusing to overwrite files");
 const groups=new Map(),network=[],starts=new Map();
 for(const r of inventory.records){
  const d=r.data||{};
  if(d.kind==="raw-network") {network.push({recordId:r.id,frameId:r.frameId??null,...d});continue;}
  if(d.kind==="raw-body-start"&&typeof d.requestId==="string") {const key=JSON.stringify([r.frameId??null,d.requestId,d.direction]);starts.set(key,(starts.get(key)||0)+1);continue;}
  if(!["raw-body-chunk","raw-body-end"].includes(d.kind)||typeof d.requestId!=="string")continue;
  const key=JSON.stringify([r.frameId??null,d.requestId,d.direction,d.part]);
  if(!groups.has(key))groups.set(key,{frameId:r.frameId??null,requestId:d.requestId,direction:d.direction,part:d.part,chunks:[],end:null});
  const g=groups.get(key);
  if(d.kind==="raw-body-chunk")g.chunks.push({index:d.index,data:d.data,encoding:d.encoding,recordId:r.id});else g.end=d;
 }
 const parts=[];
 for(const [key,g] of groups){
  g.chunks.sort((a,b)=>a.index-b.index);
  const problems=[];
  if(!g.end)problems.push("end record missing; capture may be incomplete");
  if(g.end?.truncated)problems.push("collector reports truncation");
  if(g.end?.error)problems.push("collector error: "+g.end.error);
  if(g.end?.unavailable)problems.push("body unavailable: "+g.end.unavailable);
  if(g.end?.chunks!=null&&g.end.chunks!==g.chunks.length)problems.push("chunk count mismatch");
  const buffers=[];
  for(let i=0;i<g.chunks.length;i++){
   const c=g.chunks[i];
   if(c.index!==i)problems.push("missing, duplicate or out-of-order index at "+i);
   if(c.encoding!=="base64"||typeof c.data!=="string"||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(c.data)){problems.push("invalid chunk at "+i);continue;}
   buffers.push(Buffer.from(c.data,"base64"));
  }
  const data=Buffer.concat(buffers);
  if(g.end?.bytesCaptured!=null && g.part?.type!=="form-data-summary" && data.length!==g.end.bytesCaptured)problems.push("byte count mismatch");
  let file=null;
  if(g.chunks.length){file=crypto.createHash("sha256").update(key).digest("hex")+".bin";await fs.writeFile(path.join(output,file),data,{flag:"wx"});}
  parts.push({frameId:g.frameId,requestId:g.requestId,direction:g.direction,part:g.part,file,bytes:data.length,chunkCount:g.chunks.length,end:g.end,problems});
 }
 const directionKey=(frame,id,direction)=>JSON.stringify([frame??null,id,direction]);
 const directions=new Map();
 for(const p of parts){const k=directionKey(p.frameId,p.requestId,p.direction);if(!directions.has(k))directions.set(k,[]);directions.get(k).push(p);}
 const missing=[];
 for(const [k,count] of starts){const matching=directions.get(k)||[];if(!matching.some(p=>p.end))missing.push({key:JSON.parse(k),reason:"body started but no end record survived",startCount:count});}
 for(const event of network){
  if(typeof event.requestId!=="string")continue;
  let expected=[];
  if(event.phase==="request"&&(event.transport==="fetch"||event.transport==="xhr"||event.transport==="sendBeacon"))expected=["request"];
  if(event.phase==="response"&&(event.transport==="fetch"||event.transport==="xhr"))expected=["response"];
  if(event.phase==="snapshot"&&event.transport==="dom")expected=["dom","dom-state"];
  if(event.phase==="message"&&event.transport==="websocket")expected=[event.direction==="incoming"?"websocket-in":"websocket-out"];
  if(event.phase==="message"&&event.transport==="eventsource")expected=["eventsource-in"];
  for(const direction of expected){const k=directionKey(event.frameId,event.requestId,direction);if(!directions.has(k)&&!starts.has(k))missing.push({key:JSON.parse(k),reason:"network/snapshot observed but no body records survived"});}
 }
 for(const [k,items] of directions){
  const summary=items.find(p=>p.part?.type==="form-data-summary"&&p.end);
  if(summary){const n=items.filter(p=>["form-field","form-file"].includes(p.part?.type)&&p.end).length;if(n!==summary.end.parts)missing.push({key:JSON.parse(k),reason:"multipart part count mismatch",expected:summary.end.parts,observed:n});}
 }
 await fs.writeFile(path.join(output,"index.json"),JSON.stringify({format:"AVIS_RAW_PAYLOADS_V1",warning:"UNREDACTED: may contain credentials, private data and files. No automatic sanitization. Absence of warnings does not prove completeness.",network,parts,missing},null,2)+"\n",{flag:"wx"});
 console.log(`Reconstructed ${parts.filter(x=>x.file).length} parts; ${parts.filter(x=>x.problems.length).length} parts and ${missing.length} directions have warnings. Sensitive output: ${path.resolve(output)}`);
})().catch(e=>{console.error("Extraction failed: "+(e.stack||e));process.exitCode=1;});
