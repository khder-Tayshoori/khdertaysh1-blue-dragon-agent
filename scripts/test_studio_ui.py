"""Exercise the embedded Studio assets in a narrow Chromium viewport, entirely offline."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys
import shutil

GUI = Path(__file__).resolve().parents[1] / "src" / "gui"
FIXTURE = r"""
window.onerror = (message) => document.body.dataset.error = message;
const state={revision:1,session:"phone",workspace:"demo",model:"local",rows:[],
             busy:false,studio:true,offline:true,read_only:false};
const file={path:"a.py",sha256:"1".repeat(64),content:"def demo():\n    return 3\n"};
const guide = {path:"a.py",items:[{kind:"function",name:"demo",line:1}]};
const fixtures={
  preferences:{revision:0,text:""}, person_apps:{services:[],configured:[],linked:[],offline:true,log:[]},
  person_chat:{text:"Personal fixture"},agenda:{revision:0,items:[]},change_history:[],
  check_draft:{path:"a.py",language:"Python",has_errors:true,errors:[{line:2,byte_column:3,kind:"ERROR"}]},
  list:{files:["a.py"]},read:file,history:[],skills:{skills:[]},catalog:[["documentation","Write."]],
  notes:{revision:0,text:"تجربة"},graph:{coverage:{indexed_files:1},files:[guide]},
  evidence:{checks:{checks:[]},coverage:{indexed_files:1,bytes_read:14},plan:{steps:[]}}
};
window.fetch=async (path, opts) => {
  if(path!=="/api") throw Error("unexpected fetch");
  const body=JSON.parse(opts.body);
  if(body.action==="state")return {ok:true,json:async()=>state};
  if(body.action==="studio" && body.op==="update_agenda") {
    fixtures.agenda={revision:body.data.revision+1,items:body.data.items};
    return {ok:true,json:async()=>fixtures.agenda};
  }
  if(body.action==="studio" && body.op==="preview_set")
    return {ok:true,json:async()=>({id:"p",diff:body.data.files[0].content})};
  if(body.action!=="studio" || !(body.op in fixtures)) throw Error("unexpected operation");
  return {ok:true,json:async()=>fixtures[body.op]};
};
window.addEventListener("load", async()=>{
  const get=id=>document.getElementById(id);
  const check=(ok,label)=>{if(!ok)throw Error(label)};
  try {
    check(get("views").children.length===11,"navigation");
    for(const name of ["Files","Changes","Today","Talk","Apps","Memory","Graph","Review","Transfer","Compare","Chat"]){
      await showPage(name);
      if(name==="Files"){await openFile(file.path);check(get("editor").value===file.content,"read")}
      if(name==="Memory")check(get("notes").value==="تجربة","notes");
      if(name==="Graph")check(get("diagram").textContent.includes("a.py"),"map");
      if(name==="Review")check(get("proof").textContent.includes("UNVERIFIED"),"proof");
      check(document.documentElement.scrollWidth<=innerWidth+1,"overflow on "+name);
    }
    await showPage("Files");
    const settle=async()=>{for(let i=0;i<35;i++)await Promise.resolve();};
    await showPage("Talk");
    get("say").value="مرحبا";get("askPrivate").click();await settle();
    check(get("conversation").textContent.includes("Personal fixture"),"personal chat");
    check(state.rows.length===0,"conversation isolation");
    let mic,started=0,played=0;
    window.SpeechRecognition=class {
      processLocally=false;
      start(){mic=this;started++}
      abort(){}
    };
    window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
    Object.defineProperty(window,"speechSynthesis",{configurable:true,value:{
      getVoices:()=>[{name:"Test",lang:"ar-SY",localService:true}],
      speak:u=>{played++;queueMicrotask(()=>u.onend())},cancel:()=>{}
    }});
    get("continueCall").checked=true;
    get("speakNow").click();await settle();
    check(mic?.processLocally && mic.lang==="ar-SY","local microphone");
    mic.onresult({results:[[{transcript:"مرحبا مجددا"}]]});await settle();
    check(started===2 && played===1,"speak then resume");
    get("endCall").click();await settle();
    mic.onresult({results:[[{transcript:"stale voice"}]]});await settle();
    check(!get("conversation").textContent.includes("stale voice"),"late callback discarded");
    check(document.documentElement.scrollWidth<=innerWidth+1,"voice controls");
    get("talkReset").click();await settle();
    await showPage("Apps");check(get("appPolicy").textContent.includes("Local only"),"offline account gate");
    fixtures.person_apps={services:[{slug:"gmail",name:"Gmail",read:["GMAIL_FETCH_EMAILS"],write:[]}],
      configured:["gmail"],linked:["gmail"],log:[]};
    fixtures.person_status={status:"ACTIVE"};
    fixtures.person_schema={fields:{properties:{query:{type:"string"}}}};
    fixtures.person_prepare={nonce:"fixture",action:"GMAIL_FETCH_EMAILS",arguments:{query:"in:inbox"}};
    fixtures.person_confirm={display:"Review my mail"};
    await apps.go("gmail","GMAIL_FETCH_EMAILS");
    get("appForm").requestSubmit();await settle();
    check(!get("operationReview").hidden && get("appResponse").hidden,"preview before execution");
    get("appFields").querySelector("input").dispatchEvent(new Event("input"));
    check(get("operationReview").hidden,"edits invalidate approval");
    get("appForm").requestSubmit();await settle();
    get("approveAction").click();await settle();
    check(!get("appResponse").hidden && get("appOutput").value==="Review my mail","account response");
    get("toReply").click();await settle();
    check(get("say").value.includes("Review my mail") && !get("conversation").textContent,"manual transfer");
    get("talkReset").click();await settle();
    await showPage("Files");
    get("checkSyntax").click(); await settle();
    check(get("syntaxInfo").textContent.includes("New syntax issue"),"syntax feedback");
    get("syntaxInfo").querySelector("button").click(); await settle();
    check(get("editor").selectionStart===file.content.indexOf("    return"),"jump to line");
    get("stageFile").click(); await settle();
    check(get("staged").querySelector("textarea")?.value===file.content,"stage");
    get("findWord").value="return 3";get("replaceWord").value="return 5";
    get("replaceAll").click(); await settle();
    get("previewSet").click(); await settle();
    check(get("groupDiff").textContent.includes("return 5"),"preview");
    get("undoDrafts").click(); await settle();
    check(get("applySet").disabled,"preview invalidated");
    const usual=fixtures.person_chat;
    fixtures.person_chat={text:JSON.stringify({files:[{path:"a.py",content:"x = 7"}]})};
    window.confirm=()=>true;
    get("modelList").value="first, second, third";get("goal").value="Use seven";
    get("compareModels").click();
    for(let k=0;k<6;k++)await settle();
    check(get("candidates").children.length===3,"three proposals");
    get("candidates").querySelector("button").click();await settle();
    check(get("staged").querySelector("textarea")?.value==="x = 7","load candidate for review");
    check(get("applySet").disabled && !get("candidates").children.length,"no automatic edits");
    fixtures.person_chat=usual;
    await showPage("Today");
    get("quick").value="اجتماع ١٤:٣٠ ٣٠د !١\nWrite docs 15m";
    get("saveTasks").click(); await settle();
    check(get("schedule").querySelectorAll(".event").length===2,"two time blocks");
    check(get("schedule").textContent.includes("14:30"),"Arabic appointment");
    get("schedule").querySelector("button").click(); await settle();
    check(!get("focusPanel").hidden,"focus start");
    get("pauseFocus").click(); await settle();
    check(get("pauseFocus").textContent==="Resume","pause timer");
    get("finishFocus").click(); await settle();
    check(get("focusPanel").hidden,"focus stop");
    check(get("schedule").querySelectorAll(".event").length===1,"mark complete");
    check(document.documentElement.scrollWidth<=innerWidth+1,"calendar overflow");
    check(!get("local").hidden,"offline controls");
    check(!get("error").textContent,"page error");
    document.body.dataset.passed="studio";
  } catch (e) {document.body.dataset.error=e.message;}
});
"""
with TemporaryDirectory() as folder:
    root = Path(folder)
    page = (GUI / "index.html").read_text(encoding="utf8")
    for name in ("core.js","studio.js","desk.js","apps.js","talk.js","app.js","app.css"):
        shutil.copyfile(GUI / name,root / name)
        page=page.replace('"/'+name+'"','"'+name+'"')
    (root / "index.html").write_text(page.replace("</head>","<script>"+FIXTURE+"</script></head>"),encoding="utf8")
    for width in (390,1280):
        cmd=[sys.argv[1],"--headless","--disable-gpu","--no-first-run","--disable-background-networking",
             "--user-data-dir="+str(root/"profile"),f"--window-size={width},844","--virtual-time-budget=2000",
             "--dump-dom",(root/"index.html").as_uri()]
        doc=subprocess.run(cmd,capture_output=True,timeout=30,check=True).stdout.decode()
        body=doc.split("<body",1)[1].split(">",1)[0]
        assert 'data-passed="studio"' in body and 'data-error=' not in body,body
        print("Studio pages passed at",width)
