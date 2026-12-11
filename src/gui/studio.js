"use strict";
const core = StudioCore;
const studio = async (op, data = {}) => {
  const target = session;
  const out = await api("studio", {session:target, op, data});
  if (target !== session) throw Error("Session changed. Refresh this view.");
  return out;
};
function node(tag, text, parent) {
  const entry = document.createElement(tag);
  if (text != null) entry.textContent = text;
  if (parent) parent.append(entry);
  return entry;
}
function showIssue(e) {
  el("error").textContent = e.message || String(e);
}
function control(parent, text, onClick) {
  const button = node("button", text, parent);
  button.type = "button";
  button.onclick = async () => {
    button.disabled = true;
    el("error").textContent = "";
    try { await onClick(); } catch (e) { showIssue(e); }
    finally { button.disabled = false; }
  };
  return button;
}
function download(file, blob) {
  const a = node("a");
  a.download = file;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 60000);
}
function transcript() {
  return current.rows.filter(([role]) => ["You","Dragon"].includes(role))
    .map(([role,text]) => role + "\n" + text).join("\n\n");
}
