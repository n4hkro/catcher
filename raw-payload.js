// Opt-in, sensitive payload collector. Runs in the page's MAIN world.
// Never sends network requests itself. Values travel through the local bridge.
(() => {
  "use strict";
  if (window.__AVIS_RAW_PAYLOAD__) return;
  window.__AVIS_RAW_PAYLOAD__ = true;
  const CHANNEL = "__AVIS_RAW_CAPTURE_V1__";
  const MAX_BYTES = 16 * 1024 * 1024, CHUNK_BYTES = 192 * 1024, MAX_PARTS = 200;
  let enabled = true, accepting = true;
  const pending=new Set(), inFlight=new Set(), acks=new Map();
  const emit = record => { if (enabled) try { window.postMessage({channel: CHANNEL, kind:"record", record}, "*"); } catch {} };
  const id = () => { try { return crypto.randomUUID(); } catch { return Date.now() + "-" + Math.random().toString(36).slice(2); } };
  function emitChunk(record) {
    if(!enabled)return Promise.reject(Error("collector-stopped"));
    const ackId=id();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{acks.delete(ackId);reject(Error("bridge-ack-timeout"));},15000);
      acks.set(ackId,{resolve,reject,timer});
      try { window.postMessage({channel:CHANNEL,kind:"record",record,ackId},"*"); }
      catch(e){clearTimeout(timer);acks.delete(ackId);reject(e);}
    });
  }
  function headers(value) {
    try { return [...new Headers(value || {}).entries()]; } catch { return []; }
  }
  function base64(bytes) {
    let result = "";
    for (let i = 0; i < bytes.length; i += 16384) result += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(result);
  }
  async function capturePart(requestId, direction, part, stream, budget) {
    let index = 0, captured = 0, truncated = false, error = null;
    if (!stream?.getReader) {
      emit({kind:"raw-body-end", requestId, direction, part, chunks:0, bytesCaptured:0, unavailable:"no-readable-stream"});
      return;
    }
    const reader = stream.getReader();
    try {
      while (enabled) {
        const {done, value} = await reader.read();
        if (done) break;
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        const take = Math.min(bytes.byteLength, Math.max(0, MAX_BYTES - budget.bytes));
        for (let at = 0; at < take; at += CHUNK_BYTES) {
          const data = bytes.subarray(at, Math.min(at + CHUNK_BYTES, take));
          await emitChunk({kind:"raw-body-chunk", requestId, direction, part, index, encoding:"base64", data:base64(data)});
          index++; captured += data.byteLength; budget.bytes += data.byteLength;
        }
        if (take < bytes.byteLength) {
          truncated = true;
          try { reader.cancel().catch(() => {}); } catch {}
          break;
        }
      }
      if (!enabled) truncated = true;
    } catch (e) { error = String(e?.message || e); truncated=true; try { reader.cancel().catch(()=>{}); } catch {} }
    finally { try { reader.releaseLock(); } catch {} }
    emit({kind:"raw-body-end", requestId, direction, part, chunks:index, bytesCaptured:captured, truncated, error});
  }
  function bytesStream(bytes) { return new Blob([bytes]).stream(); }
  function captureBody(requestId,direction,value,contentType=null) {
    emit({kind:"raw-body-start",requestId,direction,time:new Date().toISOString()});
    const task=captureBodyImpl(requestId,direction,value,contentType);
    pending.add(task);task.finally(()=>pending.delete(task));return task;
  }
  async function captureBodyImpl(requestId, direction, value, contentType = null) {
    const budget = {bytes:0};
    try {
      if (value == null) { emit({kind:"raw-body-end",requestId,direction,part:{type:"none"},chunks:0,bytesCaptured:0}); return; }
      if (value instanceof FormData) {
        let index = 0;
        for (const [name, item] of value.entries()) {
          if (index >= MAX_PARTS || budget.bytes >= MAX_BYTES) {
            emit({kind:"raw-body-end",requestId,direction,part:{type:"form-data"},truncated:true,reason:"part-or-byte-limit"}); return;
          }
          const part = typeof item === "string" ? {type:"form-field",name,index} : {type:"form-file",name,index,fileName:item.name||null,mime:item.type||null,size:item.size};
          const stream = typeof item === "string" ? bytesStream(new TextEncoder().encode(item)) : item.stream();
          await capturePart(requestId,direction,part,stream,budget); index++;
        }
        emit({kind:"raw-body-end",requestId,direction,part:{type:"form-data-summary"},parts:index,bytesCaptured:budget.bytes}); return;
      }
      let stream, type;
      if (typeof value === "string" || value instanceof URLSearchParams) { type = typeof value === "string" ? "text" : "urlencoded"; stream = bytesStream(new TextEncoder().encode(String(value))); }
      else if (value instanceof Blob) { type="blob"; stream=value.stream(); }
      else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) { type="bytes"; stream=bytesStream(value); }
      else if (value?.getReader) { type="stream"; stream=value; }
      else { emit({kind:"raw-body-end",requestId,direction,part:{type:typeof value},unavailable:"unsupported-body-type"}); return; }
      await capturePart(requestId,direction,{type,contentType},stream,budget);
    } catch (e) { emit({kind:"raw-body-end",requestId,direction,part:{type:"unknown"},error:String(e?.message||e)}); }
  }
  const nativeFetch = window.fetch;
  if (nativeFetch) window.fetch = function(input, init) {
    if (!enabled || !accepting) return nativeFetch.apply(this, arguments);
    const requestId = id();
    let url, method, requestHeaders, bodyValue, contentType, unsafeRequestStream=false;
    try {
      const req = input instanceof Request ? input : null;
      url = new URL(req ? req.url : String(input), location.href).href;
      method = String(init?.method || req?.method || "GET").toUpperCase();
      requestHeaders = headers(init?.headers || req?.headers);
      contentType = requestHeaders.find(h => h[0].toLowerCase() === "content-type")?.[1] || null;
      bodyValue = init && Object.prototype.hasOwnProperty.call(init,"body") ? init.body : req?.body ? req.clone().body : null;
      unsafeRequestStream=Boolean(init && Object.prototype.hasOwnProperty.call(init,"body") && bodyValue?.getReader);
    } catch { return nativeFetch.apply(this, arguments); }
    emit({kind:"raw-network",requestId,phase:"request",transport:"fetch",url,method,headers:requestHeaders,time:new Date().toISOString()});
    // Never await instrumentation before dispatching the page request.
    if(unsafeRequestStream){emit({kind:"raw-body-start",requestId,direction:"request"});emit({kind:"raw-body-end",requestId,direction:"request",part:{type:"stream"},unavailable:"uncloned-request-stream"});}
    else captureBody(requestId,"request",bodyValue,contentType).catch(() => {});
    let result;
    inFlight.add(requestId);
    try { result = nativeFetch.apply(this, arguments); }
    catch (e) { inFlight.delete(requestId); emit({kind:"raw-network",requestId,phase:"error",transport:"fetch",error:String(e?.message||e)}); throw e; }
    return Promise.resolve(result).then(response => {
      inFlight.delete(requestId);
      if (enabled) {
        try {
          emit({kind:"raw-network",requestId,phase:"response",transport:"fetch",url:response.url||url,status:response.status,responseType:response.type,headers:headers(response.headers),time:new Date().toISOString()});
          const clone=response.clone();
          captureBody(requestId,"response",clone.body,response.headers.get("content-type")).catch(() => {});
        } catch (e) { emit({kind:"raw-body-end",requestId,direction:"response",part:{type:"stream"},error:String(e?.message||e)}); }
      }
      return response;
    }, error => { inFlight.delete(requestId); emit({kind:"raw-network",requestId,phase:"error",transport:"fetch",error:String(error?.message||error)}); throw error; });
  };
  const proto=XMLHttpRequest.prototype, open=proto.open, send=proto.send, setHeader=proto.setRequestHeader, states=new WeakMap();
  proto.open=function(method,url) {
    const result=open.apply(this,arguments);
    try { states.set(this,{requestId:id(),method:String(method).toUpperCase(),url:new URL(String(url),location.href).href,headers:[]}); } catch {}
    return result;
  };
  proto.setRequestHeader=function(name,value) {
    const result=setHeader.apply(this,arguments);
    try { if(enabled&&accepting)states.get(this)?.headers.push([String(name),String(value)]); } catch {}
    return result;
  };
  proto.send=function(value) {
    if (!enabled || !accepting) return send.apply(this,arguments);
    const state=states.get(this);
    if (state) try {
      emit({kind:"raw-network",requestId:state.requestId,phase:"request",transport:"xhr",url:state.url,method:state.method,headers:state.headers,time:new Date().toISOString()});
      captureBody(state.requestId,"request",value).catch(() => {});
      inFlight.add(state.requestId);
      this.addEventListener("loadend",() => {
        inFlight.delete(state.requestId);
        if (!enabled) return;
        try {
          emit({kind:"raw-network",requestId:state.requestId,phase:"response",transport:"xhr",status:this.status,responseType:this.responseType||"text",headersText:this.getAllResponseHeaders(),time:new Date().toISOString()});
          const response = this.responseType === "json" ? JSON.stringify(this.response) : (this.responseType === "" || this.responseType === "text") ? this.responseText : this.response;
          captureBody(state.requestId,"response",response,this.getResponseHeader("content-type")).catch(() => {});
        } catch (e) { emit({kind:"raw-body-end",requestId:state.requestId,direction:"response",part:{type:"xhr"},error:String(e?.message||e)}); }
      },{once:true});
    } catch {}
    try { return send.apply(this,arguments); } catch(e) { if(state)inFlight.delete(state.requestId); throw e; }
  };
  try {
    const beacon=navigator.sendBeacon;
    if(beacon)navigator.sendBeacon=function(url,data){
      const result=beacon.apply(this,arguments);
      if(enabled&&accepting)try{const requestId=id();emit({kind:"raw-network",requestId,phase:"request",transport:"sendBeacon",url:new URL(String(url),location.href).href,method:"POST",queued:result,time:new Date().toISOString()});captureBody(requestId,"request",data).catch(()=>{});}catch{}
      return result;
    };
  } catch {}
  // Capture WebSocket messages observed by page-created connections, without opening connections.
  try {
    const Native=window.WebSocket;
    if(Native) window.WebSocket=new Proxy(Native,{construct(target,args,newTarget){
      const socket=Reflect.construct(target,args,newTarget);
      try {
        const url=String(args[0]);
        socket.addEventListener("message",event=>{if(!enabled||!accepting)return;const requestId=id();emit({kind:"raw-network",requestId,phase:"message",transport:"websocket",direction:"incoming",url,time:new Date().toISOString()});captureBody(requestId,"websocket-in",event.data).catch(()=>{});});
        const nativeSend=socket.send;
        socket.send=function(data){const result=nativeSend.apply(this,arguments);if(enabled&&accepting){const requestId=id();emit({kind:"raw-network",requestId,phase:"message",transport:"websocket",direction:"outgoing",url,time:new Date().toISOString()});captureBody(requestId,"websocket-out",data).catch(()=>{});}return result;};
      } catch {}
      return socket;
    }});
  } catch {}
  try {
    const Native=window.EventSource;
    if(Native) window.EventSource=new Proxy(Native,{construct(target,args,newTarget){
      const source=Reflect.construct(target,args,newTarget);
      try {source.addEventListener("message",event=>{if(!enabled||!accepting)return;const requestId=id();emit({kind:"raw-network",requestId,phase:"message",transport:"eventsource",url:String(args[0]),lastEventId:event.lastEventId||null,time:new Date().toISOString()});captureBody(requestId,"eventsource-in",event.data).catch(()=>{});});}catch{}
      return source;
    }});
  } catch {}
  function rawSnapshot(reason) {
    if (!enabled || !accepting || !document.documentElement) return;
    const requestId=id();
    try {
      emit({kind:"raw-network",requestId,phase:"snapshot",transport:"dom",url:location.href,reason,time:new Date().toISOString()});
      const html=(document.doctype ? "<!DOCTYPE "+document.doctype.name+">\n" : "") + document.documentElement.outerHTML;
      captureBody(requestId,"dom",html,"text/html; charset=utf-8").catch(() => {});
      const storage = name => { try { const s=window[name], out=[]; for(let i=0;i<s.length;i++){const key=s.key(i);out.push([key,s.getItem(key)]);} return out; } catch(e){return {error:String(e?.message||e)};} };
      const fields=[], shadows=[], elements=[...document.querySelectorAll("*")];
      for(let i=0;i<elements.length && i<20000;i++) {
        const el=elements[i];
        if(el.shadowRoot) { shadows.push({hostIndex:i,html:el.shadowRoot.innerHTML}); elements.push(...el.shadowRoot.querySelectorAll("*")); }
        if(/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName||"")) fields.push({index:i,tag:el.tagName,type:el.type||null,name:el.name||null,id:el.id||null,value:el.value,checked:el.checked??null,selectedIndex:el.selectedIndex??null});
      }
      let cookie=null; try{cookie=document.cookie;}catch{}
      const state=JSON.stringify({documentCookie:cookie,localStorage:storage("localStorage"),sessionStorage:storage("sessionStorage"),fields,shadows,elementLimit:20000,elementsTruncated:elements.length>20000});
      captureBody(requestId,"dom-state",state,"application/json").catch(() => {});
    } catch(e) { emit({kind:"raw-body-end",requestId,direction:"dom",part:{type:"snapshot"},error:String(e?.message||e)}); }
  }
  window.__AVIS_RAW_PREPARE_STOP__=async(timeoutMs=20000)=>{
    accepting=false;
    const deadline=Date.now()+timeoutMs;
    while((pending.size||inFlight.size)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
    const result={pendingBodies:pending.size,inFlightRequests:inFlight.size,timedOut:Boolean(pending.size||inFlight.size)};
    if(result.timedOut)emit({kind:"raw-network",phase:"drain-timeout",transport:"capture",...result,requestIds:[...inFlight].slice(0,100),time:new Date().toISOString()});
    enabled=false;
    // Give already-posted bridge messages an opportunity to enter its queue.
    await new Promise(resolve=>setTimeout(resolve,100));
    return result;
  };
  window.addEventListener("message", e => {
    if (e.source !== window || e.data?.channel !== CHANNEL) return;
    if(e.data.kind==="ack"&&typeof e.data.ackId==="string"){
      const a=acks.get(e.data.ackId);if(a){clearTimeout(a.timer);acks.delete(e.data.ackId);if(e.data.ok)a.resolve();else a.reject(Error(e.data.reason||"bridge-rejected"));}return;
    }
    if (e.data.command === "STOP") {enabled=false;accepting=false;}
    if (e.data.command === "START_RAW") {enabled=true;accepting=true;}
    if (e.data.command === "SNAPSHOT") rawSnapshot("manual");
  });
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded",()=>setTimeout(()=>rawSnapshot("initial"),500),{once:true});
  else setTimeout(()=>rawSnapshot("initial"),500);
})();
