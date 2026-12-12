"use strict";
// Normalize both JSON Schema and the flat schema returned by older toolkits.
const AppsCore=(()=>{
  function fields(schema) {
    if(!schema || typeof schema!=="object") throw Error("Service supplied no form");
    const properties=schema.properties || schema;
    const required=Array.isArray(schema.required)?schema.required:[];
    return Object.entries(properties).filter(([name,item])=>item && typeof item==="object" &&
      !Array.isArray(item) && /^[A-Za-z_][\w.-]{0,79}$/.test(name) &&
      !/token|password|secret|credential|authorization|api_key/i.test(name))
      .map(([name,item])=>{
        const kind=(item.anyOf||[]).find(x=>x.type && x.type!=="null")||item;
        const type=Array.isArray(kind.type)?kind.type.find(t=>t!=="null"):kind.type;
        return {name,type:type||"string",description:String(item.description||"").slice(0,300),
          choices:kind.enum,required:required.includes(name)||item.required===true};
      }).sort((a,b)=>Number(b.required)-Number(a.required));
  }
  function build(fields,values) {
    const result=Object.create(null);
    for(const f of fields) {
      const raw=values.get(f.name)||"";
      if(!raw.trim()) {if(f.required)throw Error("Required · "+f.name);continue;}
      if(["number","integer"].includes(f.type)) {
        const n=Number(raw);
        if(!Number.isFinite(n)||(f.type==="integer"&&!Number.isSafeInteger(n))) throw Error("Invalid number for "+f.name);
        result[f.name]=n;
      } else if(f.type==="boolean") result[f.name]=raw==="true";
      else if(f.type==="object" || f.type==="array") {
        let v;
        try {v=JSON.parse(raw);} catch {throw Error("Invalid structured value for "+f.name);}
        if(!v || typeof v!=="object" || Array.isArray(v)!==(f.type==="array")) throw Error("Check "+f.name);
        result[f.name]=v;
      } else result[f.name]=raw;
    }
    return result;
  }
  function link(url) {
    const u=new URL(url);
    if(u.origin!=="https://connect.composio.dev" || u.username || u.password || !u.pathname.startsWith("/link/"))
      throw Error("Unrecognized connection URL");
    return u.href;
  }
  return {fields,build,link};
})();
if(typeof module!=="undefined") module.exports=AppsCore;
