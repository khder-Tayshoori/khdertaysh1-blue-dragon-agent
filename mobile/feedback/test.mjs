import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
test("optional reports retain only the submitted fields and expire",async()=>{
  const writes=[];
  const env={REPORTS:{put:async(...args)=>writes.push(args)}};
  const post=payload=>{
    const body=JSON.stringify(payload);
    return worker.fetch(new Request("https://example.test/report",{method:"POST",body,
      headers:{"Content-Type":"application/json","Content-Length":String(Buffer.byteLength(body))}}),env);
  };
  assert.equal((await post({category:"unsafe",details:"تجربة"})).status,201);
  for(const bad of [null,{}, {category:"bad",details:""},{category:"privacy",details:"",transcript:"no"},
      {category:"other",details:"q".repeat(601)}])assert.equal((await post(bad)).status,400);
  assert.equal((await worker.fetch(new Request("https://example.test/report"),env)).status,405);
  assert.equal(writes.length,1);
  assert.equal(JSON.parse(writes[0][1]).details,"تجربة");
  assert.equal(writes[0][2].expirationTtl,2592000);
});
