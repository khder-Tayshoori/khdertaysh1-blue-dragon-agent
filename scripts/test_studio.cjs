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
  const scripts = ["core.js","app.js","studio.js"].map(gui).join("\n");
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
