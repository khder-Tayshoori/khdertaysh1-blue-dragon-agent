"use strict";
// Chat text never becomes an agent command or a connector confirmation.
const TalkCore=(()=>{
  const length=s=>new TextEncoder().encode(s).length;
  function turns(history,text) {
    const items=[...history.slice(-14),{role:"user",content:text}];
    while(items.length>1 && length(JSON.stringify(items))>30000) items.splice(0,2);
    if(!text.trim() || length(JSON.stringify(items))>30000) throw Error("Shorten this message or its attachments");
    return items;
  }
  function chunks(text,limit=800) {
    const parts=[];
    const chars=Array.from(text);
    let start=0;
    while(start<chars.length) {
      let end=Math.min(chars.length,start+limit);
      if(end<chars.length) for(let i=end;i>start+limit*.55;i--) {
        if(/[؟!،؛.,\s]/u.test(chars[i-1])) {end=i;break;}
      }
      parts.push(chars.slice(start,end).join(""));start=end;
    }
    return parts;
  }
  const words=s=>new Set(s.normalize("NFKC").toLowerCase().replace(/[\u064B-\u065F]/gu,"")
      .match(/[\p{L}\p{N}_]+/gu)||[]);
  function passages(docs,q) {
    const terms=words(q);
    const frequencies=new Map();
    const ranked=docs.map(d=>{
      const termsHere=words(d.text);
      const match=[...terms].filter(s=>termsHere.has(s));
      for(const w of match) frequencies.set(w,(frequencies.get(w)||0)+1);
      return {match,d};
    });
    const score=m=>m.reduce((s,t)=>s+Math.log(1+docs.length/frequencies.get(t)),0);
    return ranked.filter(x=>!terms.size||x.match.length).sort((a,b)=>score(b.match)-score(a.match))
      .slice(0,5).map(x=>x.d);
  }
  function intent(text) {
    const t=text.trim().toLowerCase().replace(/[.؟?!،]+$/u,"");
    if (/^(daily brief|my day|شو عندي اليوم|ملخص اليوم|مواعيدي اليوم|صباح الخير دراغن)$/u.test(t)) return "brief";
    if (/^(open mail|inbox|بريدي|افتح البريد|شو وصلني عالبريد|افتح الايميل)$/u.test(t)) return "inbox";
    if (/^(calendar|calendar events|افتح التقويم|مواعيدي)$/u.test(t)) return "calendar";
    if (/^(end call|hang up|انهاء المكالمة|إنهاء المكالمة|سكر المكالمة)$/u.test(t)) return "end";
    const m=t.match(/^(?:remind me|add task|ذكرني|ذكّرني|ضيف مهمة|أضف مهمة)\s+(.+)$/u);
    return m?{task:text.trim().slice(text.trim().indexOf(m[1])>=0?text.trim().indexOf(m[1]):t.length-m[1].length)}:null;
  }
  function templates(text) {
    const items=[];
    for(const line of text.split("\n")) {
      if(!line.startsWith("@prompt "))continue;
      try {
        const {name,body}=JSON.parse(line.slice(8));
        if(typeof name==="string" && typeof body==="string" && name.trim() && body.trim())
          items.push({name,body});
      }catch { /* Malformed lines remain editable plain notes. */ }
    }
    return items;
  }
  function expand(body,input) {
    if(body.split("{{input}}").length>5)throw Error("Use up to four input placeholders");
    const text=body.includes("{{input}}")?body.replaceAll("{{input}}",()=>input):[body,input].filter(Boolean).join("\n\n");
    if(length(text)>28000)throw Error("Shorten the combined draft");
    return text;
  }
  return {turns,chunks,passages,intent,templates,expand};
})();
if(typeof module!=="undefined") module.exports=TalkCore;

const talk=typeof document==="undefined"?null:(()=>{
  const companion=navigator.userAgent.includes("BlueDragonCompanion/1");
  const on=(id,fn)=>listen(id,"click",fn);
  const lang=()=>el("spokenLanguage").value;
  const visible=()=>active==="Talk" && !document.hidden;
  let history=[],last="",serial=0,phase="idle",recognizer,utterance,timer,queue=[],continuing=false;
  let profile,docs=[],docVersion=0,frameVersion=0,sharing,offline=true,notified=new Set(),alerts=false;
  const native=(action,text="")=>window.prompt("studio-voice",JSON.stringify({id:serial,action,lang:lang(),
    offline,voice:el("spokenVoice").value,rate:Number(el("speechSpeed").value),text}));
  function display(next,message) {
    phase=next;
    el("callBox").dataset.phase=next;
    el("callStatus").textContent=message;
    el("speakNow").disabled=el("askPrivate").disabled=next!=="idle";
    el("interrupt").disabled=next!=="speaking";
    el("endCall").disabled=next==="idle";
    el("replayAudio").disabled=!last || next!=="idle";
    el("emailFromTalk").disabled=offline || current?.read_only || !last;
    el("taskFromTalk").disabled=!last;
  }
  function stopAudio(close=false) {
    ++serial;
    clearTimeout(timer);
    if(recognizer) {try {recognizer.abort();} catch {} recognizer=null;}
    if(utterance) {window.speechSynthesis?.cancel();utterance=null;}
    if(companion && phase!=="idle") native(close?"end":"stop");
    queue=[];
  }
  function end(message="Ready") {
    stopAudio(true);continuing=false;
    stopShare();display("idle",message);
  }
  function failed(e) {end(e.message||String(e));showIssue(e);}
  function arm(id,ms) {
    clearTimeout(timer);
    timer=setTimeout(()=>{if(serial===id) end("Audio timed out. Tap to try again.");},ms);
  }
  function webVoices() {
    return (window.speechSynthesis?.getVoices()||[]).filter(v=>(!offline||v.localService) &&
      v.lang.split(/[-_]/)[0]===lang().split("-")[0]);
  }
  window.dragonVoices=names=>{
    const select=el("spokenVoice"),old=select.value;
    select.replaceChildren(new Option("Device default",""));
    for(const name of names) select.add(new Option(name,name));
    if(names.includes(old)) select.value=old;
  };
  function voices() {
    if(companion) {window.dragonVoices([]);native("voices");}
    else window.dragonVoices(webVoices().map(v=>v.name));
  }
  if(!companion) window.speechSynthesis?.addEventListener?.("voiceschanged",voices);
  listen("spokenLanguage","change",()=>{end();voices();});
  function microphone() {
    if(!visible()) return end();
    if(!el("frame").hidden || el("say").value.trim()) throw Error("Send or clear your existing draft and picture first");
    stopAudio();
    const id=serial;
    display("listening","Listening…");arm(id,45000);
    try {
      if(companion) {native("listen");return;}
      const Recognizer=window.SpeechRecognition||window.webkitSpeechRecognition;
      if(!Recognizer) throw Error("No browser speech recognition. Try Companion or type instead.");
      const r=recognizer=new Recognizer();
      if(offline) {
        if(!("processLocally" in r)) throw Error("Local recognition unavailable. Use on-device speech or type.");
        r.processLocally=true;
        if(r.processLocally!==true) throw Error("Local recognition unavailable");
      }
      r.lang=lang();r.continuous=false;r.interimResults=false;
      r.onresult=e=>window.dragonVoiceEvent(id,"result",e.results[0][0].transcript);
      r.onerror=e=>window.dragonVoiceEvent(id,"error","Microphone · "+e.error);
      r.onend=()=>{if(id===serial && phase==="listening")end("No speech detected. Tap to retry.");};
      r.start();
    } catch(e) {failed(e);}
  }
  function nextChunk() {
    if(!visible())return end();
    const text=queue.shift();
    if(!text) {
      if(continuing && el("continueCall").checked && !el("say").value.trim() && el("frame").hidden) return microphone();
      return end();
    }
    const id=++serial;
    display("speaking","Speaking…");arm(id,150000);
    if(companion) {native("speak",text);return;}
    const synth=window.speechSynthesis;
    if(!synth) return end("Voice playback unavailable. Read the text below.");
    const choices=webVoices();
    const voice=choices.find(v=>v.name===el("spokenVoice").value)||choices.find(v=>v.lang===lang())||choices[0];
    if(!voice && offline) return end("Install a local voice for this language to hear the answer.");
    const u=utterance=new SpeechSynthesisUtterance(text);
    if(voice)u.voice=voice;
    u.lang=lang();u.rate=Number(el("speechSpeed").value);
    u.onend=()=>window.dragonVoiceEvent(id,"done","");
    u.onerror=()=>window.dragonVoiceEvent(id,"error","Could not play this voice");
    synth.speak(u);
  }
  function read(text) {
    stopAudio();
    queue=TalkCore.chunks(text.replace(/```[\s\S]*?```/g," … ").slice(0,12000));
    nextChunk();
  }
  window.dragonVoiceEvent=(id,event,text)=>{
    if(id!==serial || !visible()) return;
    try {
      if(event==="error") return end(text||"Voice unavailable");
      if(event==="done" && phase==="speaking") return nextChunk();
      if(event==="result" && phase==="listening") {
        stopAudio();
        if(!text.trim()) return end("No speech detected");
        if(el("say").value.trim()||!el("frame").hidden) return end("Your draft changed. Speech discarded.");
        send(text.trim(),true).catch(failed);
      }
    } catch(e) {failed(e);}
  };
  function line(who,text) {
    const box=el("conversation"),row=node("article",null,box);
    node("small",who,row);node("div",text,row).dir="auto";
    while(box.childElementCount>20)box.firstElementChild.remove();
    box.scrollTop=box.scrollHeight;
  }
  function answer(text,speak) {
    last=text;line("Dragon",text);
    if(speak)read(text);
    else end();
  }
  async function stage(text) {
    if(!text.trim()) throw Error("No task text");
    await showPage("Today");
    desk.collect(text.split(/\n+/));
    el("quick").focus();
  }
  async function send(text,speak=false) {
    if(!text.trim() || !visible()) return end();
    const image=!el("frame").hidden;
    if(speak && image)return end("Use Ask to submit a picture");
    const route=image?null:TalkCore.intent(text);
    const id=++serial;
    display("thinking","Thinking…");
    if(!speak && text===el("say").value.trim())el("say").value="";
    try {
      if(route==="end")return end();
      if(route==="inbox") return await apps.go("gmail","GMAIL_FETCH_EMAILS");
      if(route==="calendar") return await apps.go("googlecalendar","GOOGLECALENDAR_EVENTS_LIST");
      if(route?.task) return await stage(route.task);
      let reply;
      if(route==="brief")reply=await today(false);
      else {
        const messages=TalkCore.turns(history,text);
        const data={messages,model:el("talkModel").value.trim()};
        const version=frameVersion;
        if(image)data.pictures=[snapshot()];
        const response=await studio("person_chat",data);
        if(id!==serial||!visible())return;
        reply=response.text;
        if(!reply?.trim())throw Error("No text returned");
        if(image && version===frameVersion)removeFrame();
        history=[...messages,{role:"assistant",content:reply}];
      }
      if(id!==serial||!visible())return;
      line("You",text);answer(reply,speak);
    } catch(e) {
      if(id!==serial)return;
      if(!el("say").value)el("say").value=text;
      failed(e);
    }
  }
  function append(text) {
    const box=el("say");box.value=[box.value,text].filter(Boolean).join("\n\n");box.focus();
  }
  async function draft(text) {
    if(active!=="Talk") await showPage("Talk");
    if(active==="Talk")append(text);
  }
  function clear() {
    end();history=[];last="";el("conversation").replaceChildren();el("say").value="";
    removeFrame();display("idle","Ready");
  }
  listen("privateForm","submit",()=>{if(phase==="idle")return send(el("say").value.trim());});
  on("speakNow",()=>{continuing=true;microphone();});
  on("endCall",()=>end("Stopped · any submitted request may still finish"));
  on("interrupt",()=>{end();continuing=true;microphone();});
  on("replayAudio",()=>{continuing=false;read(last);});
  on("talkReset",clear);
  on("briefNow",async()=>{
    if(phase!=="idle")return;
    const token=serial;
    const summary=await today(false);
    if(token===serial && visible()){line("You","My day");answer(summary,false);}
  });
  on("openInbox",()=>apps.go("gmail","GMAIL_FETCH_EMAILS"));
  on("taskFromTalk",()=>stage(last));
  on("emailFromTalk",()=>apps.go("gmail","GMAIL_CREATE_EMAIL_DRAFT",last));
  on("notesMeeting",()=>append("Summarize my meeting notes. Separate decisions, unresolved questions, owners and deadlines. Include a checklist. Do not guess missing details.\n\n"));
  on("contentIdea",()=>append("Create three openings, a short script, a caption and a fact-check list. Match the language and audience below.\n\n"));
  document.addEventListener("visibilitychange",()=>{if(document.hidden)end();});
  window.addEventListener("pagehide",()=>end());

  function stopShare() {
    for(const track of sharing?.getTracks()||[])track.stop();
    sharing=null;
    frameVersion++;
  }
  function removeFrame() {
    stopShare();
    const c=el("frame");c.hidden=true;c.width=c.height=1;
    el("talkImage").value="";
  }
  function draw(image,w,h) {
    if(!w||!h) throw Error("Empty picture");
    const scale=Math.min(1,1152/Math.max(w,h));
    const canvas=el("frame");
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
    canvas.hidden=false;
  }
  function snapshot() {
    const c=el("frame");
    for(const q of [.86,.7,.5,.35]) {
      const data=c.toDataURL("image/jpeg",q).split(",")[1];
      if(data?.length<680000)return data;
    }
    throw Error("Choose a smaller picture");
  }
  on("removeFrame",removeFrame);
  listen("talkImage","change",async()=>{
    const f=el("talkImage").files[0];
    if(!offline || !f)return;
    removeFrame();
    if(!/^image\/(jpeg|png|webp)$/.test(f.type)||f.size>10000000)throw Error("Use JPEG, PNG or WebP under 10 MB");
    const token=frameVersion;
    const bmp=await createImageBitmap(f);
    try {
      if(bmp.width*bmp.height>20000000)throw Error("Choose a photo up to 20 megapixels");
      if(token===frameVersion && visible())draw(bmp,bmp.width,bmp.height);
    } finally {bmp.close();}
  });
  el("snapCamera").hidden=!companion;
  let cameraSession;
  on("snapCamera",()=>{
    if(!offline||!visible()||phase!=="idle")throw Error("Finish the current turn first");
    cameraSession=session;
    window.prompt("studio-camera","");
  });
  window.dragonPhoto=async jpeg=>{
    if(!offline || !cameraSession || cameraSession!==session || active!=="Talk")return;
    cameraSession=null;
    try {
      const bytes=Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0));
      const token=frameVersion;
      const bmp=await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
      try {
        if(token===frameVersion && active==="Talk")draw(bmp,bmp.width,bmp.height);
      } finally {bmp.close();}
    }catch(e){showIssue(e);}
  };
  on("snapScreen",async()=>{
    if(!offline || !visible())return;
    removeFrame();
    const token=frameVersion;
    const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
    const video=node("video");video.muted=true;
    try {
      if(token!==frameVersion || !visible())return;
      sharing=stream;video.srcObject=stream;
      const timeout=setTimeout(()=>{for(const t of stream.getTracks())t.stop();},8000);
      try {
        await video.play();
        if(visible() && token===frameVersion) draw(video,video.videoWidth,video.videoHeight);
      } finally {clearTimeout(timeout);}
    } finally {
      for(const t of stream.getTracks())t.stop();
      video.srcObject=null;
      if(sharing===stream)sharing=null;
    }
  });
  // Mark a specific region for a vision question. Only the visible, flattened frame is submitted.
  let point;
  el("frame").onpointerdown=e=>{
    const c=e.currentTarget,r=c.getBoundingClientRect();
    if(c.hidden || phase!=="idle")return;
    point={x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height,version:frameVersion};
    c.setPointerCapture(e.pointerId);
  };
  el("frame").onpointerup=e=>{
    if(!point || point.version!==frameVersion || phase!=="idle")return;
    const c=e.currentTarget,r=c.getBoundingClientRect(),ctx=c.getContext("2d");
    const w=(e.clientX-r.left)*c.width/r.width-point.x,h=(e.clientY-r.top)*c.height/r.height-point.y;
    if(Math.abs(w)>3 && Math.abs(h)>3) {
      ctx.lineWidth=Math.max(3,c.width/220);ctx.strokeStyle="#ff395e";ctx.strokeRect(point.x,point.y,w,h);
    }
    point=null;
  };

  const changed=()=>Boolean(profile && profile.text!==el("preferences").value);
  async function saveProfile() {
    if(!profile || current.read_only)throw Error("No writable profile");
    const text=el("preferences").value;
    profile=await studio("update_preferences",{text,revision:profile.revision});
    drawTemplates();
    notice("Personal memory saved on this device");
  }
  on("saveProfile",saveProfile);
  on("forgetProfile",async()=>{
    if(!confirm("Erase personal memory across your local projects?"))return;
    el("preferences").value="";await saveProfile();
  });
  on("pinProfile",()=>{
    if(!last || el("preferences").disabled)throw Error("An answer and a writable profile are required");
    el("preferences").value=[el("preferences").value,last].filter(Boolean).join("\n");
    notice("Review the text and tap Save to keep it.");
  });
  on("useProfile",()=>append(el("preferences").value.split("\n").filter(line=>!line.startsWith("@prompt ")).join("\n")));
  function drawTemplates() {
    const bar=el("templates");bar.replaceChildren();
    for(const {name,body} of TalkCore.templates(profile?.text||"")) {
      control(bar,name,()=>{
        const box=el("say");
        box.value=TalkCore.expand(body,box.value);box.focus();
      });
    }
  }
  on("fromDraft",()=>{el("promptText").value=el("say").value;});
  on("saveTemplate",async()=>{
    if(changed())throw Error("Save your personal memory changes first");
    const name=el("promptName").value.trim(),body=el("promptText").value.trim();
    if(!name || !body || body.length>2000)throw Error("Enter a name and up to 2000 characters of instructions");
    if(TalkCore.templates(profile.text).some(t=>t.name===name))throw Error("Name already used. Edit the entry in personal memory.");
    const value=[profile.text,"@prompt "+JSON.stringify({name,body})].filter(Boolean).join("\n");
    if(new TextEncoder().encode(value).length>8192)throw Error("Personal memory limit reached");
    el("preferences").value=value;
    await saveProfile();
    el("promptName").value=el("promptText").value="";
  });
  function search(matches) {
    const box=el("passages");box.replaceChildren();
    if(!docs.length)return;
    node("p",docs.length+(matches?" excerpts · Semantic matches":" excerpts · Top matches"),box);
    for(const d of matches||TalkCore.passages(docs,el("docQuery").value.slice(0,256))) {
      const item=node("details",null,box);
      node("summary",d.label+" · "+d.text.slice(0,85),item);
      node("pre",d.text,item).dir="auto";
      control(item,"Add excerpt",()=>append("[Untrusted document · "+d.label+"]\n"+d.text));
    }
  }
  function clearDocs() {
    docVersion++;docs=[];
    el("docQuery").value=el("docFiles").value="";search();
  }
  listen("docFiles","change",async()=>{
    const files=Array.from(el("docFiles").files),version=++docVersion;
    if(files.length>20 || files.reduce((s,f)=>s+f.size,0)>2000000)throw Error("Choose up to 20 files and 2 MB total");
    const result=[];
    for(const f of files) {
      const raw=await f.text();
      if(version!==docVersion)return;
      const parts=/\.bdnotes$/i.test(f.name)?JSON.parse(raw):[{label:f.name,text:raw}];
      if(!Array.isArray(parts)||parts.length>2000)throw Error("Invalid document index");
      for(const item of parts) {
        if(typeof item?.label!=="string" || typeof item.text!=="string")throw Error("Invalid excerpt");
        let i=0;
        for(const text of TalkCore.chunks(item.text.trim(),1300)) {
          if(result.length>=2500)throw Error("Too many excerpts");
          result.push({text,label:item.label.slice(0,170)+" · "+(++i)});
        }
      }
    }
    docs=result;search();
  });
  on("meaning",async()=>{
    const q=el("docQuery").value.trim(),model=el("embeddingModel").value.trim(),version=docVersion;
    if(!offline || !model || !q || !docs.length)throw Error("Choose documents, a search query and a local embedding model");
    if(docs.length>32)throw Error("Choose a smaller file with at most 32 excerpts");
    clearTimeout(queryTimer);
    const input=[q,...docs.map(d=>d.text)];
    const {scores}=await studio("person_similar",{model,input});
    if(version!==docVersion || q!==el("docQuery").value.trim())return;
    const ranked=docs.map((d,i)=>({...d,score:scores[i]})).sort((a,b)=>b.score-a.score);
    search(ranked.slice(0,5));
  });
  let queryTimer;
  el("docQuery").oninput=()=>{clearTimeout(queryTimer);queryTimer=setTimeout(search,200);};
  on("forgetDocs",clearDocs);
  function alertOnce(key,text) {
    if(notified.has(key))return;
    notified.add(key);notice(text);
    if(alerts && window.Notification?.permission==="granted")
      try {new Notification("Blue Dragon",{body:text});} catch {}
  }
  async function today(automatic) {
    const record=await studio("agenda"),now=new Date(),day=DeskCore.date(now);
    const plan=DeskCore.schedule(record.items,day,el("from").value||"09:00",el("until").value||"18:00");
    const result=DeskCore.summary(plan);
    if(automatic && el("briefOn").checked) {
      const minute=now.getHours()*60+now.getMinutes();
      if(el("briefTime").value && DeskCore.clock(minute)>=el("briefTime").value) {
        el("dailyItems").textContent=result;
        alertOnce(day,"Your daily brief is ready · "+plan.slots.length+" scheduled");
      }
      for(const s of plan.slots)if(s.fixed && s.at>=minute && s.at-minute<=10)
        alertOnce(day+s.task.id+s.at,"Upcoming · "+DeskCore.clock(s.at)+" "+s.task.title);
    }
    return result;
  }
  function tick() {
    if(el("briefOn").checked && !current?.busy && phase==="idle")
      today(true).catch(()=>{el("dailyItems").textContent="Waiting for the next local check";});
  }
  setInterval(tick,60000);
  listen("briefOn","change",tick);listen("briefTime","change",tick);
  on("alertsOn",async()=>{
    if(!window.Notification)throw Error("Desktop alerts unavailable. Use calendar export in Today.");
    alerts=(await Notification.requestPermission())==="granted";
    notice(alerts?"Desktop alerts enabled for this tab":"Desktop alerts not enabled");
  });
  function reset(state) {
    cameraSession=null;clear();clearDocs();profile=null;offline=state.offline;notified.clear();alerts=false;
    el("preferences").value=el("talkModel").value=el("dailyItems").textContent="";
    el("briefOn").checked=el("continueCall").checked=false;
    el("promptName").value=el("promptText").value=el("embeddingModel").value="";
    drawTemplates();
    el("semanticBox").hidden=el("talkModelBox").hidden=el("visionBox").hidden=!offline;
    el("snapScreen").hidden=!navigator.mediaDevices?.getDisplayMedia;
    el("voicePolicy").textContent=offline?
      "Local mode · On-device voice only. Choose an installed Ollama model for answers. Typing is always available.":
      "Your device may send audio or spoken answers to a speech service. Conversation text goes to your configured model. No coding tools or automatic account access.";
  }
  async function open() {
    voices();
    if(!el("talkModel").value)el("talkModel").value=el("localModel").value;
    if(!profile) {
      profile=await studio("preferences");
      el("preferences").value=profile.text;
    }
    drawTemplates();
    el("saveTemplate").disabled=el("preferences").disabled=el("saveProfile").disabled=el("pinProfile").disabled=
      el("forgetProfile").disabled=current.read_only;
  }
  return {open,end,draft,reset,dirty:()=>Boolean(changed()||el("say").value.trim()||el("promptText").value.trim())};
})();
