'use strict';
/* Todo se guarda en este telefono (IndexedDB). Nada sale de aqui, salvo la foto que se manda a Gemini si pones tu clave. */
const local=(()=>{
  let base=null;const oyentes=new Set();
  const abrir=()=>base||(base=new Promise((si,no)=>{const q=indexedDB.open('mi-ruta-de-dinero',1);q.onupgradeneeded=()=>{q.result.createObjectStore('docs');q.result.createObjectStore('fotos')};q.onsuccess=()=>si(q.result);q.onerror=()=>no(q.error)}));
  const tx=async(almacenes,modo,fn)=>{const d=await abrir();return new Promise((si,no)=>{const t=d.transaction(almacenes,modo);let v;t.oncomplete=()=>si(v&&'result' in v?v.result:undefined);t.onabort=t.onerror=()=>no(t.error||new Error('guardado'));v=fn(t)})};
  const leer=(a,k)=>tx([a],'readonly',t=>t.objectStore(a).get(k));
  const poner=(a,k,v)=>tx([a],'readwrite',t=>{t.objectStore(a).put(v,k)});
  const quitar=(a,k)=>tx([a],'readwrite',t=>{t.objectStore(a).delete(k)});
  const todos=async a=>{const[k,v]=await Promise.all([tx([a],'readonly',t=>t.objectStore(a).getAllKeys()),tx([a],'readonly',t=>t.objectStore(a).getAll())]);return k.map((x,i)=>[x,v[i]])};
  const canal='BroadcastChannel' in self?new BroadcastChannel('mi-ruta'):null;
  const avisa=async()=>{for(const f of oyentes)await f()};
  if(canal)canal.onmessage=()=>avisa();
  const cambio=async()=>{await avisa();canal?.postMessage(1)};
  const id=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
  const snap=(k,v)=>({id:k.split('/').pop(),exists:v!==undefined,data:()=>v,metadata:{fromCache:false}});
  const oye=(f,mal)=>{const g=()=>f().catch(e=>mal?.(e));oyentes.add(g);g();return()=>oyentes.delete(g)};
  const doc=k=>({id:k.split('/').pop(),set:async v=>{await poner('docs',k,v);await cambio()},delete:async()=>{await quitar('docs',k);await cambio()},onSnapshot:(f,m)=>oye(async()=>f(snap(k,await leer('docs',k))),m)});
  const db={doc,collection:c=>({doc:i=>doc(c+'/'+(i||id())),onSnapshot:(f,m)=>oye(async()=>f({docs:(await todos('docs')).filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>snap(k,v)),metadata:{fromCache:false}}),m)})};
  const assets={upload:async b=>{const i=id();await poner('fotos',i,b);return{id:i}},delete:i=>quitar('fotos',i)};
  const lee=k=>{try{return localStorage.getItem(k)||''}catch{return''}};
  const clave=v=>{if(v===undefined)return lee('clave');try{lista=null;v?localStorage.setItem('clave',v):localStorage.removeItem('clave')}catch{}};
  const b64=b=>new Promise((si,no)=>{const r=new FileReader();r.onload=()=>si(r.result);r.onerror=()=>no(r.error);r.readAsDataURL(b)});
  const aBlob=u=>{const m=/^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]*)$/.exec(u);if(!m)throw new Error('foto');const s=atob(m[2]),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return new Blob([a],{type:m[1]})};

  /* Gemini, con la clave de la persona. Si un modelo esta saturado o sin cupo, prueba el siguiente. */
  const G='https://generativelanguage.googleapis.com/v1beta/models';let lista=null;
  const modelos=async()=>{if(lista)return lista;let q;try{q=await fetch(G+'?pageSize=200',{headers:{'x-goog-api-key':clave()}})}catch{throw{code:'sin_red'}}
    if(!q.ok)throw{code:[400,401,403].includes(q.status)?'clave':'rate_limited'};
    const ver=n=>+(/gemini-([\d.]+)/.exec(n)?.[1]||0),lite=n=>/lite/.test(n)?1:0;
    lista=((await q.json()).models||[]).filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent')&&/^models\/gemini-[\d.]+-flash/.test(m.name)&&!/image|tts|audio|live|embed|exp|preview|customtools/.test(m.name)).map(m=>m.name.slice(7)).sort((a,b)=>lite(a)-lite(b)||ver(b)-ver(a)).slice(0,5);
    return lista};
  const sample={limits:async()=>clave()?{images:{}}:{},json:async(texto,{images})=>{
    if(!navigator.onLine)throw{code:'sin_red'};
    const[,tipo,datos]=/^data:([^;]+);base64,(.*)$/.exec(await b64(images[0]));
    const cuerpo=JSON.stringify({contents:[{parts:[{inline_data:{mime_type:tipo,data:datos}},{text:texto}]}],generationConfig:{temperature:0,responseMimeType:'application/json'}});
    let lleno=false;
    for(const m of await modelos()){const c=new AbortController(),r=setTimeout(()=>c.abort(),60000);let q;
      try{q=await fetch(`${G}/${m}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':clave()},body:cuerpo,signal:c.signal});
        if(q.ok){const j=await q.json(),t=(j.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||'').join('');const v=JSON.parse(t.slice(t.indexOf('{'),t.lastIndexOf('}')+1));if(typeof v.total==='string')v.total=Number(v.total)||0;return v}
      }catch(e){if(e?.name==='AbortError'||e instanceof SyntaxError)continue;throw{code:'sin_red'}}finally{clearTimeout(r)}
      if(q.status===429||q.status>=500){lleno=true;continue}
      if(q.status===404)continue;
      if(q.status===401||q.status===403)throw{code:'clave'};
      const e=await q.json().catch(()=>null);if(/api key/i.test(e?.error?.message||''))throw{code:'clave'};
    }
    throw{code:lleno?'rate_limited':'error'}}};

  /* Respaldo: un solo archivo con ajustes, movimientos y fotos */
  const K='data/users/yo/ajustes',C='data/users/yo/lists/movimientos/';
  async function exporta(){
    const d=await todos('docs'),fotos={};for(const[k,b]of await todos('fotos'))fotos[k]=await b64(b);
    const o={app:'mi-ruta-de-dinero',v:1,fecha:new Date().toISOString(),ajustes:d.find(([k])=>k===K)?.[1]||null,movimientos:d.filter(([k])=>k.startsWith(C)).map(([k,v])=>({...v,id:k.slice(C.length)})),fotos};
    const h=new Date(),n=`respaldo-mi-ruta-${h.getFullYear()}-${String(h.getMonth()+1).padStart(2,'0')}-${String(h.getDate()).padStart(2,'0')}.json`;
    const u=URL.createObjectURL(new Blob([JSON.stringify(o)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=n;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);
    try{localStorage.setItem('respaldo',Date.now())}catch{}return n}
  const esNum=x=>typeof x==='number'&&isFinite(x);
  function revisa(o){
    if(o?.app!=='mi-ruta-de-dinero'||o.v!==1||!Array.isArray(o.movimientos))throw new Error('formato');
    const a=o.ajustes;if(a&&!(Array.isArray(a.metas)&&a.metas.every(g=>g&&g.id&&esNum(g.o)&&g.o>0)&&Array.isArray(a.cats)&&a.cats.every(c=>c&&c.id&&esNum(c.lim))&&Array.isArray(a.planes)&&a.planes.every(p=>p&&Array.isArray(p.hechas)&&esNum(p.monto))&&Array.isArray(a.hitos)))throw new Error('ajustes');
    if(!o.movimientos.every(m=>m&&/^[\w-]+$/.test(m.id)&&/^\d{4}-\d\d-\d\d$/.test(m.f)&&(m.t==='ing'||m.t==='gas')&&esNum(m.usd)))throw new Error('movimientos');
    return{ajustes:a,movimientos:o.movimientos,fotos:Object.entries(o.fotos||{}).map(([k,u])=>[k,aBlob(u)])}}
  const importa=async o=>{await tx(['docs','fotos'],'readwrite',t=>{const d=t.objectStore('docs'),f=t.objectStore('fotos');d.clear();f.clear();if(o.ajustes)d.put(o.ajustes,K);for(const{id,...m}of o.movimientos)d.put(m,C+id);for(const[k,b]of o.fotos)f.put(b,k)});canal?.postMessage(1)};

  navigator.storage?.persist?.().catch(()=>{});
  return{clave,exporta,revisa,importa,ultimo:()=>Number(lee('respaldo'))||0,
    foto:async i=>{const b=await leer('fotos',i);return b?URL.createObjectURL(b):''},
    use:async n=>{if(n==='db')await abrir();return{db,assets,sample,user:{id:async()=>'yo'}}[n]||null}};
})();
