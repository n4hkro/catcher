(() => {
  "use strict";
  if (window.__AVIS_RAW_BRIDGE__) return;
  window.__AVIS_RAW_BRIDGE__ = true;
  const C="__AVIS_RAW_CAPTURE_V1__", MAX_RECORD_CHARS=2*1024*1024, MAX_QUEUE=3000, MAX_QUEUE_CHARS=64*1024*1024, CONCURRENCY=2;
  const ALLOWED_KINDS=new Set(["dom-snapshot","user-interaction","route-change","network","capture-diagnostic","raw-network","raw-body-start","raw-body-chunk","raw-body-end"]);
  let active=false,ready=false,queueChars=0,inFlight=0,assetInFlight=0,diagnosticsInFlight=0,diagTimer=null;
  const q=[],seen=new Set(),diagnostics={};
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function issue(key,n=1){diagnostics[key]=(diagnostics[key]||0)+n;if(!diagTimer)diagTimer=setTimeout(()=>{diagTimer=null;sendDiagnostics().catch(()=>{});},1000);}
  async function sendDiagnostics(){
    const batch={...diagnostics}; for(const k of Object.keys(batch)) delete diagnostics[k];
    if(!Object.keys(batch).length)return true;
    diagnosticsInFlight++;let timer;
    try{
      const r=await Promise.race([chrome.runtime.sendMessage({type:"DIAGNOSTICS",counts:batch}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("diagnostic-timeout")),5000);})]);
      if(r?.ok)return true;
    }catch{}finally{clearTimeout(timer);diagnosticsInFlight--;}
    for(const [k,n] of Object.entries(batch))diagnostics[k]=(diagnostics[k]||0)+n;
    return false;
  }
  function ack(item,ok,reason){if(item.ackId)window.postMessage({channel:C,kind:"ack",ackId:item.ackId,ok,reason:reason||null},"*");}
  async function deliver(item){
    let reply=null;
    for(let attempt=0;attempt<3;attempt++){
      try {reply=await chrome.runtime.sendMessage({type:"RECORD",data:item.data});break;}
      catch {if(attempt<2)await pause(100*(attempt+1));}
    }
    const ok=Boolean(reply?.ok);
    if(!ok){issue(reply?.limit?"record_limit":reply?.ignored?"worker_rejected":"delivery_failed");}
    ack(item,ok,ok?null:reply?.reason||reply?.limit||reply?.error||"delivery-failed");
  }
  function pump(){
    if(!ready||!active)return;
    while(inFlight<CONCURRENCY&&q.length){
      const item=q.shift();queueChars-=item.chars;inFlight++;
      deliver(item).finally(()=>{inFlight--;pump();});
    }
  }
  function enqueue(data,ackId){
    let chars=0;
    try {if(!data||typeof data!=="object"||Array.isArray(data)||!ALLOWED_KINDS.has(data.kind))throw Error();chars=JSON.stringify(data).length;}catch{issue("invalid_record");ack({ackId},false,"invalid-record");return;}
    if(chars>MAX_RECORD_CHARS){issue("oversized_record");ack({ackId},false,"oversized-record");return;}
    if(ready&&!active){ack({ackId},false,"inactive-bridge");return;}
    if(q.length>=MAX_QUEUE||queueChars+chars>MAX_QUEUE_CHARS){issue("bridge_queue_overflow");ack({ackId},false,"bridge-queue-overflow");return;}
    q.push({data,ackId,chars});queueChars+=chars;pump();
  }
  function filter(rawUrls){
    const out=[];
    for(const raw of (Array.isArray(rawUrls)?rawUrls:[]).slice(0,100))try{
      const u=new URL(raw,location.href),p=u.pathname,lower=p.toLowerCase();
      if(u.protocol!=="https:"||!p||p.endsWith("/")||/(?:^|\/)api(?:\/|$)/i.test(p)||lower.includes("file-storage")||lower.includes("/download/")||lower.includes("attachment"))continue;
      if(!/\.(?:m?js|cjs|css|map|json|svg|wasm|woff2?|ttf|otf|eot)$/i.test(p)&&/\.[^/]+$/.test(p))continue;
      u.hash="";if(!seen.has(u.href)){seen.add(u.href);out.push(u.href);}
    }catch{}
    return out;
  }
  async function sendAssets(urls){
    assetInFlight++;
    try{const r=await chrome.runtime.sendMessage({type:"ASSETS",urls});if(!r?.ok){issue("asset_delivery_failed");urls.forEach(url=>seen.delete(url));}}
    catch{issue("asset_delivery_failed");urls.forEach(url=>seen.delete(url));}
    finally{assetInFlight--;}
  }
  const waitingAssets=[];
  window.addEventListener("message",e=>{
    if(e.source!==window||e.data?.channel!==C)return;
    const m=e.data;
    if(m.kind==="record")enqueue(m.record,typeof m.ackId==="string"?m.ackId:null);
    else if(m.kind==="assets"){
      const raw=Array.isArray(m.urls)?m.urls:[];
      if(raw.length>5000)issue("asset_queue_overflow",raw.length-5000);
      for(let i=0;i<Math.min(raw.length,5000);i+=100){
        const urls=filter(raw.slice(i,i+100));if(!urls.length)continue;
        if(!ready){if(waitingAssets.length<50)waitingAssets.push(urls);else{issue("asset_queue_overflow");urls.forEach(url=>seen.delete(url));}}
        else if(active)sendAssets(urls);
      }
    }
  });
  // Called from the popup in this isolated world after the page collector has stopped.
  window.__AVIS_RAW_BRIDGE_DRAIN__=async(timeoutMs=30000)=>{
    const deadline=Date.now()+timeoutMs;
    while((q.length||inFlight||assetInFlight||diagnosticsInFlight)&&Date.now()<deadline){pump();await pause(50);}
    if(diagTimer){clearTimeout(diagTimer);diagTimer=null;}
    await sendDiagnostics();
    const result={queued:q.length,inFlight,assetInFlight,diagnosticsInFlight,unsentDiagnostics:{...diagnostics},timedOut:Boolean(q.length||inFlight||assetInFlight||diagnosticsInFlight)};
    if(!result.timedOut)active=false;
    return result;
  };
  window.__AVIS_RAW_BRIDGE_START__=()=>{active=true;pump();};
  chrome.runtime.onMessage.addListener(m=>{
    if(m?.type==="SNAPSHOT")window.postMessage({channel:C,command:"SNAPSHOT"},"*");
    if(m?.type==="STOP_CAPTURE"){active=false;window.postMessage({channel:C,command:"STOP"},"*");}
    if(m?.type==="START_CAPTURE"){active=true;window.postMessage({channel:C,command:"START"},"*");pump();}
  });
  chrome.runtime.sendMessage({type:"STATE"}).then(r=>{
    active=Boolean(r?.captureFrame);ready=true;
    if(active){for(const urls of waitingAssets)sendAssets(urls);pump();}
    else {while(q.length){const item=q.shift();ack(item,false,"outside-session");}queueChars=0;}
  }).catch(()=>{ready=true;issue("state_unavailable");while(q.length)ack(q.shift(),false,"state-unavailable");queueChars=0;});
})();
