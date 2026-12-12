"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const core = require("../src/gui/core.js");
const fs = require("node:fs");
const path = require("node:path");
const gui = file=>fs.readFileSync(path.join(__dirname,"..","src","gui",file),"utf8");

test("Studio controls and classic scripts form one consistent client",()=>{
  const html = gui("index.html"), ids = Array.from(html.matchAll(/\bid="([^"]+)"/g),m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  const scripts = ["core.js","app.js","studio.js","desk.js","apps.js","talk.js"].map(gui).join("\n");
  new Function(scripts);
  for (const [,id] of scripts.matchAll(/\b(?:el|listen)\("([\w-]+)"/g))
    assert.ok(ids.includes(id), "missing "+id);
  assert.match(html, /<iframe[^>]+sandbox=""/);
});
test("exact checks, missing, stale, limited, failed and cancelled evidence",()=>{
  const fresh={observed:true,evidence:{evidence_id:"E1"},freshness:"matches_bounded_workspace_snapshot"};
  const r={finished:true,checks:{checks:[fresh]}};
  assert.equal(core.status(r),"VERIFIED");
  assert.equal(core.status({...r,coverage:{limited:true}}),"PARTIAL");
  assert.equal(core.status({...r,plan:{steps:[{status:"pending"}]}}),"PARTIAL");
  assert.equal(core.status({...r,cancelled:true}),"BLOCKED");
  assert.equal(core.status({...r,finished:false}),"FAILED");
  assert.equal(core.status({finished:true}),"UNVERIFIED");
  assert.equal(core.status({finished:true,checks:{checks:[{...fresh,observed:false}]}}),"UNVERIFIED");
});
test("only unambiguous call edges, never treated as runtime proof",()=>{
  const a={path:"a.py",items:[{kind:"call",name:"turn",line:3,scope:"entry"}]};
  const b={path:"b.py",items:[{kind:"function",name:"turn",line:1}]};
  assert.equal(core.graph([a,b])[0].to,"b.py");
  assert.equal(core.graph([a,b,{...b,path:"c.py"}]).length,0);
});
test("use paired counts from one request, distinguish estimates from reported usage",()=>{
  const counts = metrics=>core.requestCounts({provider_request_metrics:metrics});
  assert.deepEqual(counts({usage:{input_tokens:0,output_tokens:3}}),{input:0,output:3,reported:true});
  assert.deepEqual(counts({usage:{prompt_tokens:4,completion_tokens:2}}),{input:4,output:2,reported:true});
  assert.deepEqual(counts({estimated_message_tokens:5,estimated_tool_tokens:2,
    estimated_output_tokens:1,usage:{input_tokens:10}}),{input:7,output:1,reported:false});
  assert.equal(counts({usage:{input_tokens:8}}),null);
  assert.equal(core.requestCounts(null),null);
});
test("visual tolerance, color and alpha differences",()=>{
  assert.equal(core.changes([0,1,2,255],[1,2,3,255]).changed,0);
  assert.equal(core.changes([0,1,2,255],[0,1,2,0]).changed,1);
  assert.throws(()=>core.changes([0,1,2,255],[]));
});
test("redaction and inert HTML",()=>{
  const raw = "someone@example.com Bearer private-value https://example.com/secret";
  assert.doesNotMatch(core.redact(raw),/example|private-value/);
  const doc = core.documentText("## Test\n<script>x</script>\n## End",true);
  assert.ok(!doc.includes("<script>") && doc.includes("&lt;script&gt;"));
  assert.equal(doc.match(/<section /g).length,2);
});
test("encrypted transfer roundtrip, tamper and incorrect passphrase",async()=>{
  const pass="synthetic-user-pass", value={version:1,notes:"مرحبا",draft:"write",transcript:"",tasks:"[]"};
  const raw=await (await core.seal(value,pass)).arrayBuffer();
  assert.deepEqual(await core.unseal(raw,pass),value);
  await assert.rejects(core.unseal(raw,"other-user-pass"));
  const edit=new Uint8Array(raw);
  edit[edit.length-1]^=1;
  await assert.rejects(core.unseal(raw,pass));
  await assert.rejects(core.seal(value,"short"));
});

const deskCore=require("../src/gui/desk.js");
const day="2026-12-12", defaults={day,time:"",priority:2,after:"",minutes:25};
function task(id,title,attrs={}) {
  return {...defaults,id:String(id).repeat(32),title,done:false,...attrs};
}
test("Arabic and English task capture, invalid dates and appointment boundaries",()=>{
  const now=new Date("2026-12-31T12:00:00");
  const a=deskCore.parse("بكرا ١٤:٣٠ اجتماع ٣٠د !١",defaults,now);
  assert.deepEqual(a,{...defaults,title:"اجتماع",minutes:30,day:"2027-01-01",time:"14:30",priority:1,done:false});
  assert.equal(deskCore.parse("- [ ] Write docs 20m",defaults).minutes,20);
  for (const entry of ["bad 2027-02-29","late 23:50 60m","bad 0m","!1 20m","31:20 invalid"])
    assert.throws(()=>deskCore.parse(entry,defaults));
});
test("fit prerequisites before appointments and defer work that cannot fit",()=>{
  const note=task(1,"Prepare",{priority:3,minutes:30});
  const appointment=task(2,"Talk",{time:"10:00",minutes:45,after:note.id,priority:1});
  const long=task(3,"Next week",{minutes:90});
  const short=task(4,"Reply",{minutes:15,after:appointment.id});
  const plan=deskCore.schedule([long,short,appointment,note],day,"09:00","11:00");
  assert.deepEqual(plan.slots.map(x=>x.task.id),[note.id,appointment.id,short.id]);
  assert.equal(plan.blocked[0].task.id,long.id);
  assert.equal(plan.notes.length,0);
  assert.equal(plan.total,90);
  assert.equal(plan.slots[2].at,645);
  assert.match(deskCore.summary(plan),/Deferred/);
});
test("no silent rescheduling of missed appointments and conflicting calendar events",()=>{
  const plan=deskCore.schedule([task(1,"Past",{time:"08:00",day:"2026-12-10"}),
    task(2,"Call",{time:"13:00"}),task(3,"Demo",{time:"13:10"})],day,"09:00","18:00");
  assert.equal(plan.blocked.length,1);
  assert.match(plan.notes.join(" "),/Overlap/);
  assert.throws(()=>deskCore.calendar(plan));
  const pending=task(4,"First",{day:"2026-12-20"});
  const child=task(5,"Second",{after:pending.id});
  assert.equal(deskCore.schedule([pending,child],day,"09:00","18:00").blocked.length,1);
});
test("calendar uses local wall time, stable IDs, alarms, UTF-8 folding and escaped descriptions",()=>{
  const plan=deskCore.schedule([task(2,"تجربة ".repeat(15)+";a,b\r\nEND:VEVENT")],day,"10:00","11:00");
  const raw=deskCore.calendar(plan,new Date("2026-12-11T20:00:00Z"));
  assert.ok(raw.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
  const text=raw.replaceAll("\r\n ","");
  assert.equal(text.match(/\r\nEND:VEVENT\r\n/g).length,1);
  assert.ok(text.includes("\\;a\\,b\\nEND:VEVENT"));
  assert.match(text,/DTSTART:20261212T100000\r\nDTEND:20261212T102500/);
  assert.match(text,/DTSTAMP:20261211T200000Z/);
  assert.match(text,/TRIGGER:-PT5M/);
});
test("local proposals stay within staged paths and literal substitutions are reversible",()=>{
  const base=[{path:"a.py",content:"amount + amount",expected_sha256:"base1"},
    {path:"b.py",content:"amount",expected_sha256:"base2"}];
  const batch=deskCore.literal(base,"amount","$&");
  assert.equal(batch[0].content,"$& + $&");
  assert.equal(base[1].content,"amount");
  const entry={path:"a.py",content:"total",expected_sha256:"forged"};
  const result=deskCore.proposal(JSON.stringify({files:[entry]}),base);
  assert.equal(result[0].expected_sha256,"base1");
  assert.equal(result[1].content,"amount");
  for (const files of [[entry,entry],[{...entry,path:"unknown"}],[{...entry,content:"💻".repeat(1100)}]])
    assert.throws(()=>deskCore.proposal(JSON.stringify({files}),base));
});
test("generated daily agendas never overlap flexible tasks or lose due tasks",()=>{
  for (let seed=1;seed<=100;seed++) {
    const items=Array.from({length:16},(_,i)=>task(i+1,"task "+i,
      {minutes:5+((seed*17+i*7)%65),priority:1+(i%3)}));
    items[7].time="12:00";
    const p=deskCore.schedule(items,day,"08:30","17:00");
    assert.equal(new Set([...p.slots,...p.blocked].map(s=>s.task.id)).size,items.length);
    for (let i=1;i<p.slots.length;i++) assert.ok(p.slots[i-1].stop<=p.slots[i].at);
  }
});

test("2,000 dependency schedules conserve tasks and respect the time window",()=>{
  for (let seed=1;seed<=2000;seed++) {
    const items=[];
    for (let i=0;i<25;i++) {
      const after=i>0 && (seed+i)%3===0 ? items[(seed*67+3)%i].id : "";
      items.push({...defaults,done:false,title:"work "+i,id:i.toString(16).padStart(32,"0"),
        priority:(seed*i)%3+1,minutes:5+((seed+i*7)%50),after});
    }
    const p=deskCore.schedule(items.reverse(),day,"08:00","20:00");
    const ends=new Map();
    for (const [index,s] of p.slots.entries()) {
      assert.ok(s.at>=480 && s.stop<=1200);
      if (index) assert.ok(p.slots[index-1].stop<=s.at);
      if (s.task.after) assert.ok(ends.get(s.task.after)<=s.at);
      ends.set(s.task.id,s.stop);
    }
    assert.equal(p.slots.length+p.blocked.length,25);
    assert.equal(new Set([...p.slots,...p.blocked].map(s=>s.task.id)).size,25);
  }
});

const T=require("../src/gui/talk.js"), A=require("../src/gui/apps.js");
test("spoken shortcuts only open review screens or a local agenda",()=>{
  assert.equal(T.intent("شو عندي اليوم؟"),"brief");
  assert.equal(T.intent("افتح البريد"),"inbox");
  assert.deepEqual(T.intent("ذكرني بكرا ١٤:٣٠ اجتماع"),{task:"بكرا ١٤:٣٠ اجتماع"});
  assert.deepEqual(T.intent("Remind me Call Alex"),{task:"Call Alex"});
  for(const text of ["yes","send it","confirm","احذف رسائلي","نفذ الأمر","publish","approve","run tests"])
    assert.equal(T.intent(text),null);
});
test("Arabic and emoji stay intact in speech chunks and recent turns fit by bytes",()=>{
  const text="هذا سطر للتجربة! 💎".repeat(222);
  const chunks=T.chunks(text,43);
  assert.equal(chunks.join(""),text);
  assert.ok(chunks.every(c=>Array.from(c).length<=43 && c===Buffer.from(c).toString()));
  const history=Array.from({length:20},(_,i)=>({role:i%2?"assistant":"user",content:text}));
  const turns=T.turns(history,"التالي");
  assert.ok(turns.length%2===1 && turns.length<=15 && Buffer.byteLength(JSON.stringify(turns))<=30000);
  assert.equal(turns.at(-1).content,"التالي");
  assert.throws(()=>T.turns([],"س".repeat(16000)));
});
test("document matching counts distinct normalized words, retains source labels",()=>{
  const docs=[{label:"a",text:"المشروع"},{label:"b",text:"مَوعِد المشروع FRIDAY"}];
  assert.equal(T.passages(docs,"موعد المشروع")[0].label,"b");
  assert.deepEqual(T.passages(docs,"Friday"),[docs[1]]);
  assert.equal(T.passages(docs,"absent").length,0);
});
test("connector forms preserve types, reject broken structured input and filter credential fields",()=>{
  const fields=A.fields({properties:{text:{type:"string"},n:{type:"integer"},items:{type:"array"},
    api_key:{type:"string"},flag:{anyOf:[{type:"null"},{type:"boolean"}]}},required:["text"]});
  assert.equal(fields.length,4);
  const m=new Map([["n","7"],["items",'["x"]'],["flag","false"]]);
  assert.throws(()=>A.build(fields,m));
  m.set("text","رسالة");
  assert.deepEqual({...A.build(fields,m)},{text:"رسالة",n:7,items:["x"],flag:false});
  m.set("n","7.3");assert.throws(()=>A.build(fields,m));
  m.set("n","7");m.set("items","{}");assert.throws(()=>A.build(fields,m));
});
test("link policy and connector allowlist",()=>{
  const origin="https://connect.composio.dev";
  assert.equal(A.link(origin+"/link/fixture"),origin+"/link/fixture");
  for(const url of [origin+"/other","https://connect.composio.dev.invalid/link/x","http://connect.composio.dev/link/x","javascript:void(0)"])
    assert.throws(()=>A.link(url));
  const services=JSON.parse(gui("services.json"));
  assert.equal(new Set(services.map(s=>s.slug)).size,15);
  for(const s of services) {
    assert.ok(s.read.concat(s.write).length>0);
    assert.ok(!s.read.some(a=>s.write.includes(a)));
  }
});

test("local comparison separates incomplete syntax coverage, parse failures and transport failures",()=>{
  const {assess,rank}=deskCore;
  const rows=[{error:"failed",ms:1},{report:assess({reviews:[{has_errors:true}]},1),ms:2},
    {report:assess({},1),ms:3},{report:assess({reviews:[{limited:true}]},1),ms:4},
    {report:assess({reviews:[{}]},1),ms:6},{report:assess({reviews:[{}]},1),ms:5}];
  assert.deepEqual(rows.sort(rank).map(r=>r.ms),[5,6,3,4,2,1]);
  assert.equal(rows.filter(r=>r.report?.complete).length,2);
});

test("templates load only explicit plain text and insert the draft literally",()=>{
  const item={name:"Assistant",body:"Summarize {{input}} in Arabic"};
  assert.deepEqual(T.templates("normal note\n@prompt invalid\n@prompt "+JSON.stringify(item)),[item]);
  assert.equal(T.expand(item.body,"$& {{input}}"),"Summarize $& {{input}} in Arabic");
  assert.equal(T.expand("Review","Hello"),"Review\n\nHello");
  assert.throws(()=>T.expand("{{input}}".repeat(12),"large"));
});
