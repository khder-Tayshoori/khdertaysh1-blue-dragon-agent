"use strict";
// Pure transformations shared between the phone client and the offline benchmark.
const StudioCore = (() => {
  const encoder = new TextEncoder();
  const bytes = s => encoder.encode(s);
  function status(report) {
    const rows = report.checks?.checks || [];
    if (report.cancelled || ["blocked", "deferred_cooldown", "cancelled"].includes(report.status))
      return "BLOCKED";
    if (report.status === "failed" || (report.finished === false && report.status !== "needs_verification"))
      return "FAILED";
    const fresh = rows.filter(r => r.observed && r.evidence?.evidence_id &&
      r.freshness === "matches_bounded_workspace_snapshot");
    if (rows.length && fresh.length === rows.length && report.finished === true &&
        !report.coverage?.limited && report.status !== "needs_verification" &&
        !(report.plan?.steps || []).some(s => s.status !== "completed")) return "VERIFIED";
    if (rows.some(r => r.observed)) return "PARTIAL";
    return "UNVERIFIED";
  }
  function requestCounts(context) {
    const metrics = context?.provider_request_metrics;
    if (!metrics) return null;
    const data = metrics.usage;
    const input = data?.input_tokens ?? data?.prompt_tokens;
    const output = data?.output_tokens ?? data?.completion_tokens;
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    if (valid(input) && valid(output)) return {input,output,reported:true};
    const {estimated_message_tokens:m, estimated_tool_tokens:t, estimated_output_tokens:o} = metrics;
    if (![m,t].every(valid)) return null;
    return {input:m+t,output:valid(o) ? o : null,reported:false};
  }
  function changes(before, after, threshold = 20) {
    if (before.length !== after.length || !before.length || before.length % 4)
      throw Error("Choose images of the same dimensions");
    const overlay = new Uint8ClampedArray(before.length);
    let changed = 0;
    for (let i = 0; i < before.length; i += 4) {
      const different = [0,1,2,3].some(j => Math.abs(before[i+j] - after[i+j]) > threshold);
      if (different) changed++;
      overlay[i] = different ? 255 : before[i] * .27;
      overlay[i+1] = different ? 119 : before[i+1] * .27;
      overlay[i+2] = different ? 69 : before[i+2] * .27;
      overlay[i+3] = 255;
    }
    return {overlay, changed, total: before.length/4};
  }
  function graph(files) {
    const names = new Map(), edges = [];
    for (const file of files) {
      for (const item of file.items) {
        if (["call", "import"].includes(item.kind)) continue;
        names.set(item.name, names.has(item.name) ? null : {file, item});
      }
    }
    for (const file of files) {
      for (const call of file.items.filter(item => item.kind === "call")) {
        const match = names.get(call.name);
        if (match) edges.push({from:file.path, to:match.file.path, line:call.line,
          target:match.item.line, name:call.name, scope:call.scope});
      }
    }
    return edges;
  }
  function redact(s) {
    return s.replace(/\b[\w.+-]+@[\w.-]+\.\w+\b/g,"[email]")
      .replace(/\b(Bearer|Basic)\s+\S+/gi,"[authorization]")
      .replace(/((?:api[_-]?key|token|password|secret)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,"$1[hidden]")
      .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}/g,"[hidden]")
      .replace(/https?:\/\/\S+/g,"[link]")
      .replace(/(?:\/(?:home|Users)\/|[A-Za-z]:\\Users\\)[^/\\\s]+/g,"[home]");
  }
  const escape = s => s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  function documentText(text, slides) {
    const blocks = slides ? text.split(/\n(?=##? )/) : [text];
    return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Blue Dragon · Review</title><style>body{margin:auto;max-width:65rem;font:18px/1.6 system-ui;color:#123}section{padding:6vw;white-space:pre-wrap;overflow-wrap:anywhere;border-top:6px solid #2469d4}'+
      (slides ? 'section{min-height:86vh;break-before:page;font-size:1.4rem}section:first-of-type{break-before:auto}' : '')+
      '</style>'+blocks.map(x=>'<section dir="auto">'+escape(x)+'</section>').join("");
  }
  const header = bytes("BDST1");
  async function derive(pass, salt) {
    if (pass.length < 12) throw Error("Use at least 12 characters");
    const raw = await crypto.subtle.importKey("raw",bytes(pass),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},
      raw,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  async function seal(value, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = bytes(JSON.stringify(value));
    if (payload.length > 2_000_000) throw Error("Keep the handoff under 2 MB");
    const cipher = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:header},
      await derive(pass,salt),payload);
    return new Blob([header,salt,iv,cipher], {type:"application/octet-stream"});
  }
  async function unseal(buf, pass) {
    const src = new Uint8Array(buf);
    if (src.length > 2_000_049 || src.length < 50 || !header.every((v,i)=>v===src[i]))
      throw Error("Invalid Studio bundle");
    const key = await derive(pass,src.slice(5,21));
    const raw = await crypto.subtle.decrypt({name:"AES-GCM",iv:src.slice(21,33),additionalData:header},
      key,src.slice(33));
    const value = JSON.parse(new TextDecoder().decode(raw));
    if (value.version !== 1 || !["notes","draft","transcript","tasks"].every(k=>typeof value[k]==="string"))
      throw Error("Unsupported handoff format");
    return value;
  }
  return {status,requestCounts,changes,graph,redact,documentText,seal,unseal};
})();
if (typeof module !== "undefined") module.exports = StudioCore;
