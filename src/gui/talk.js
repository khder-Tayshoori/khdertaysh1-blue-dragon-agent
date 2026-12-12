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
  return {turns,chunks,passages,intent};
})();
if(typeof module!=="undefined") module.exports=TalkCore;
