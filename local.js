'use strict';
/* Todo se guarda en este telefono (IndexedDB). Nada sale de aqui, salvo la foto que se manda a Gemini si pones tu clave. */
const local=(()=>{
  let base=null;const oyentes=new Set();
  const limite=(p,ms)=>{let r;return Promise.race([p,new Promise((_,no)=>{r=setTimeout(()=>no(new DOMException('tardó demasiado','TimeoutError')),ms)})]).finally(()=>clearTimeout(r))};
  const suelta=()=>{const b=base;base=null;b?.then(d=>d.close(),()=>{})};
  const abrir=()=>base||(base=limite(new Promise((si,no)=>{const q=indexedDB.open('mi-ruta-de-dinero',1);q.onupgradeneeded=()=>{q.result.createObjectStore('docs');q.result.createObjectStore('fotos')};q.onsuccess=()=>{const d=q.result;d.onclose=()=>{base=null};d.onversionchange=suelta;si(d)};q.onerror=()=>no(q.error)}),6000).catch(e=>{base=null;throw e}));
  const intento=async(almacenes,modo,fn)=>{const d=await abrir();let t;
    try{return await limite(new Promise((si,no)=>{t=d.transaction(almacenes,modo);let v;t.oncomplete=()=>si(v&&'result' in v?v.result:undefined);t.onabort=t.onerror=()=>no(t.error||new DOMException('cancelado','AbortError'));v=fn(t)}),6000)}
    catch(e){try{t?.abort()}catch{}throw e}};
  /* Si el telefono cerro o trabo la conexion, se abre otra y se repite una vez. Las claves son fijas: repetir no duplica. */
  const tx=async(...a)=>{try{return await intento(...a)}catch(e){if(e?.name==='QuotaExceededError')throw e;console.warn('reintento',e);suelta();return intento(...a)}};
  const motivo=e=>e?.name==='QuotaExceededError'?'El teléfono no tiene espacio. Libera un poco e intenta de nuevo.':`El teléfono no terminó de guardar (${e?.name||e?.code||'error'}). No cierres esto: cierra otras ventanas donde tengas abierta la app y toca guardar otra vez.`;
  /* Ajustes y movimientos: localStorage (inmediato). IndexedDB queda solo para las fotos. */
  const P='d:',claves=()=>Object.keys(localStorage).filter(k=>k.startsWith(P));
  const leer=k=>{const v=localStorage.getItem(P+k);return v===null?undefined:JSON.parse(v)};
  const poner=(k,v)=>localStorage.setItem(P+k,JSON.stringify(v));
  const quitar=k=>localStorage.removeItem(P+k);
  const docs=()=>claves().map(k=>[k.slice(P.length),JSON.parse(localStorage.getItem(k))]);
  const todos=async a=>{const[k,v]=await Promise.all([tx([a],'readonly',t=>t.objectStore(a).getAllKeys()),tx([a],'readonly',t=>t.objectStore(a).getAll())]);return k.map((x,i)=>[x,v[i]])};
  /* Lo guardado con la version 1 se trae una sola vez, si el telefono responde. */
  const migra=async()=>{if(localStorage.getItem('migrado'))return;const v=await todos('docs');if(localStorage.getItem('migrado'))return;let n=0;for(const[k,d]of v)if(leer(k)===undefined){poner(k,d);n++}localStorage.setItem('migrado','1');if(n)await cambio()};
  const canal='BroadcastChannel' in self?new BroadcastChannel('mi-ruta'):null;
  const avisa=async()=>{for(const f of oyentes)await f()};
  let viejo=false;if(canal)canal.onmessage=()=>{if(document.hidden)viejo=true;else avisa()};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&viejo){viejo=false;avisa()}});
  const cambio=async()=>{canal?.postMessage(1);await limite(avisa(),3000).catch(()=>{})};
  const id=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
  const snap=(k,v)=>({id:k.split('/').pop(),exists:v!==undefined,data:()=>v,metadata:{fromCache:false}});
  const oye=(f,mal)=>{const g=()=>f().catch(e=>mal?.(e));oyentes.add(g);g();return()=>oyentes.delete(g)};
  const doc=k=>({id:k.split('/').pop(),set:async v=>{poner(k,v);await cambio()},delete:async()=>{quitar(k);await cambio()},onSnapshot:(f,m)=>oye(async()=>f(snap(k,leer(k))),m)});
  const db={doc,collection:c=>({doc:i=>doc(c+'/'+(i||id())),onSnapshot:(f,m)=>oye(async()=>f({docs:docs().filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>snap(k,v)),metadata:{fromCache:false}}),m)})};
  const assets={upload:async b=>{const i=id();const v={tipo:b.type,datos:await b.arrayBuffer()};await tx(['fotos'],'readwrite',t=>{t.objectStore('fotos').put(v,i)});return{id:i}},delete:i=>tx(['fotos'],'readwrite',t=>{t.objectStore('fotos').delete(i)})};
  const lee=k=>{try{return localStorage.getItem(k)||''}catch{return''}};
  const clave=v=>{if(v===undefined)return lee('clave');try{lista=null;v?localStorage.setItem('clave',v):localStorage.removeItem('clave')}catch{}};
  const b64=b=>new Promise((si,no)=>{const r=new FileReader();r.onload=()=>si(r.result);r.onerror=()=>no(r.error);r.readAsDataURL(b)});
  const aBlob=u=>{const m=/^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]*)$/.exec(u);if(!m)throw new Error('foto');const s=atob(m[2]),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return{tipo:m[1],datos:a.buffer}};
  const comoBlob=v=>v instanceof Blob?v:new Blob([v.datos],{type:v.tipo});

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
    const d=docs(),fotos={};let sinFotos=false;if(d.some(([,v])=>v.foto))try{for(const[k,b]of await todos('fotos'))fotos[k]=await b64(comoBlob(b))}catch(e){console.error(e);sinFotos=true}
    const o={app:'mi-ruta-de-dinero',v:1,fecha:new Date().toISOString(),ajustes:d.find(([k])=>k===K)?.[1]||null,movimientos:d.filter(([k])=>k.startsWith(C)).map(([k,v])=>({...v,id:k.slice(C.length)})),fotos};
    const h=new Date(),n=`respaldo-mi-ruta-${h.getFullYear()}-${String(h.getMonth()+1).padStart(2,'0')}-${String(h.getDate()).padStart(2,'0')}.json`;
    const u=URL.createObjectURL(new Blob([JSON.stringify(o)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=n;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);
    try{localStorage.setItem('respaldo',Date.now())}catch{}return{n,sinFotos}}
  const esNum=x=>typeof x==='number'&&isFinite(x);
  function revisa(o){
    if(o?.app!=='mi-ruta-de-dinero'||o.v!==1||!Array.isArray(o.movimientos))throw new Error('formato');
    const a=o.ajustes;if(a&&!(Array.isArray(a.metas)&&a.metas.every(g=>g&&g.id&&esNum(g.o)&&g.o>0)&&Array.isArray(a.cats)&&a.cats.every(c=>c&&c.id&&esNum(c.lim))&&Array.isArray(a.planes)&&a.planes.every(p=>p&&Array.isArray(p.hechas)&&esNum(p.monto))&&Array.isArray(a.hitos)))throw new Error('ajustes');
    if(!o.movimientos.every(m=>m&&/^[\w-]+$/.test(m.id)&&/^\d{4}-\d\d-\d\d$/.test(m.f)&&(m.t==='ing'||m.t==='gas'||(m.t==='bot'&&esNum(m.saldo))||(m.t==='abo'&&typeof m.n==='string'&&typeof m.deu==='string')||(m.t==='deu'&&typeof m.n==='string'&&m.usd>0&&esNum(m.ya)&&esNum(m.cuota)&&(m.cada==='una'||(['quin','mes'].includes(m.cada)&&m.cuota>0))&&/^\d{4}-\d\d-\d\d$/.test(m.vence))||(m.t==='inv'&&['compra','venta','div'].includes(m.op)&&typeof m.tk==='string'&&esNum(m.cant)))&&esNum(m.usd)))throw new Error('movimientos');
    return{ajustes:a,movimientos:o.movimientos,fotos:Object.entries(o.fotos||{}).map(([k,u])=>[k,aBlob(u)])}}
  const importa=async o=>{if(o.fotos.length)await tx(['fotos'],'readwrite',t=>{for(const[k,b]of o.fotos)t.objectStore('fotos').put(b,k)});
    const antes=docs();try{claves().forEach(k=>localStorage.removeItem(k));if(o.ajustes)poner(K,o.ajustes);for(const{id,...m}of o.movimientos)poner(C+id,m)}catch(e){claves().forEach(k=>localStorage.removeItem(k));antes.forEach(([k,v])=>poner(k,v));throw e}
    localStorage.setItem('migrado','1');canal?.postMessage(1)};

  navigator.storage?.persist?.().catch(()=>{});
  return{motivo,clave,exporta,revisa,importa,ultimo:()=>Number(lee('respaldo'))||0,
    foto:async i=>{const b=await tx(['fotos'],'readonly',t=>t.objectStore('fotos').get(i)).catch(()=>null);return b?URL.createObjectURL(comoBlob(b)):''},
    use:async n=>{if(n==='db'){localStorage.setItem('prueba','1');localStorage.removeItem('prueba');migra().catch(e=>console.warn('migracion',e))}return{db,assets,sample,user:{id:async()=>'yo'}}[n]||null}};
})();
