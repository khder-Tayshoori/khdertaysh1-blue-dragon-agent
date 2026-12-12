"use strict";
// Only the immutable packaged document can use the activity's message channel.
window.DragonMobile=(()=>{
  const pending=new Map();
  let seq=0;
  function receive(id,bytes){
    const r=pending.get(id);
    if(!r)return;
    pending.delete(id);clearTimeout(r.timer);
    try{
      if(!bytes)throw Error("This request could not be processed.");
      const raw=Uint8Array.from(atob(bytes),ch=>ch.charCodeAt(0));
      const obj=JSON.parse(new TextDecoder().decode(raw));
      if(obj.error)throw Error(obj.error);
      r.resolve(obj.value);
    }catch(e){r.reject(e);}
  }
  function request(action,fields){
    const id=++seq;
    const value=JSON.stringify({action,...fields});
    if(new TextEncoder().encode(value).length>1500000)throw Error("Select a smaller file or message");
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error("Studio timed out. Check the result before retrying."));},158000);
      pending.set(id,{resolve,reject,timer,action});
      window.prompt("dragon-api",id+"\n"+value);
    });
  }
  window.mobileCanClose=()=>!current?.busy && !current?.approval &&
    ![...pending.values()].some(r=>r.action!=="state");
  function open(state){
    el("sessions").hidden=true;
    el("brand").textContent="Blue Dragon";
    el("root").textContent=state.workspace.split("/").pop();
    const nav=el("views");
    const names=["Today","Talk","Files","Changes","Apps","Chat","Memory","Graph","Compare","Review","Transfer"];
    const links=Array.from(nav.children);
    for(const name of names){
      const b=links.find(b=>b.textContent===name);
      if(b)nav.append(b);
    }
    const report=()=>window.prompt("dragon-report","");
    control(el("privateForm").querySelector(".bar"),"Report response",report);
    control(el("compose").querySelector("footer"),"Report",report);
    const actions=node("div"); actions.className="bar";
    el("files").parentElement.prepend(actions);
    const input=node("input",null,actions);
    input.type="file";input.hidden=true;
    control(actions,"Import text",()=>input.click());
    input.onchange=async()=>{
      try{
        const f=input.files[0];if(!f)return;
        if(f.size>4096)throw Error("Choose a UTF-8 source file up to 4 KiB");
        const text=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());
        if(text.includes("\0"))throw Error("Choose a text file");
        desk.importText(f.name,text);await showPage("Changes");
        notice("Imported into drafts. Compare against disk and approve to save.");
      }catch(e){showIssue(e);}finally{input.value="";}
    };
    control(actions,"New file",async()=>{
      await showPage("Changes");el("newPath").closest("details").open=true;el("newPath").focus();
    });
    control(actions,"Example",async()=>{
      desk.importText("hello.py",'def greet(name):\n    return f"Hello, {name}!"\n\nprint(greet("Dragon"))\n');
      await showPage("Changes");notice("Review the example and compare it with disk before saving.");
    });
    control(el("stageFile").parentElement,"Export text",()=>{
      if(!editorFile)throw Error("Choose a file first");
      const name=editorFile.path.split("/").pop().replace(/[^a-zA-Z0-9_.-]/g,"_").slice(0,50);
      download("code-"+name+".txt",new Blob([el("editor").value],{type:"text/plain;charset=utf-8"}));
    });
    if(!state.offline){
      const box=el("localProposal");
      box.querySelector("summary").textContent="Ask for a code change";
      box.querySelector(".hint").textContent="The draft includes selected source text. Check the files in Chat before sending them to your configured provider. Return to Changes to load the reply and review it.";
      let after=false;
      for(const item of box.children){if(item.tagName==="H3")after=true;if(after)item.hidden=true;}
      el("describe").hidden=true;
    }
    const intro=node("p",state.offline?
      "Use the editor and planner directly. For generated replies, choose a model on Home or run a local model on this device.":
      "Each coding question goes to the selected model. Use Changes for reviewable file suggestions. Use Talk for conversation.");
    intro.className="hint";el("history").before(intro);
    el("prompt").placeholder="Describe a change or ask about code…";
    el("appPolicy").dir="auto";
    showPage(document.body.dataset.landing==="Talk"?"Talk":"Today").catch(showIssue);
  }
  return {open,request,receive};
})();
