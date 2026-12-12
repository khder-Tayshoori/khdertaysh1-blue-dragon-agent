// Optional release integration. Bind a private REPORTS KV namespace. No public read route.
const categories = new Set(["unsafe","inaccurate","privacy","other"]);
const reply=status=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
export default {
  async fetch(request,env) {
    const u=new URL(request.url);
    if(u.pathname!=="/report" || u.search || u.protocol!=="https:")return reply(404);
    if(request.method!=="POST")return reply(405);
    if(request.headers.get("Content-Type")!=="application/json")return reply(415);
    const length=Number(request.headers.get("Content-Length"));
    if(!Number.isInteger(length)||length<2||length>4096)return reply(413);
    let body;
    try {body=await request.json();}catch{return reply(400);}
    if(!body||typeof body!=="object"||Array.isArray(body)||
        !categories.has(body.category)||typeof body.details!=="string"||body.details.length>600||
        Object.keys(body).some(k=>!["category","details"].includes(k))) return reply(400);
    if(!env.REPORTS)return reply(503);
    const at=new Date().toISOString();
    await env.REPORTS.put(at+"-"+crypto.randomUUID(),JSON.stringify({category:body.category,details:body.details,at}),
       {expirationTtl:30*86400});
    return reply(201);
  }
};
