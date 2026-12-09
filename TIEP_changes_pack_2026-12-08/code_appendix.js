/* TIEP Import Register – key functions as published 08 Dec 2026 (artifact version 1796727994-ba27).
   Copied verbatim from the page so the hosted app can match the logic. */

// ---- fk ----
function fk(v){return /^hatchery feed$/i.test(String(v||"").trim())?HNF:v;}

// ---- mudLbl ----
function mudLbl(l){const t=String(l||"").trim();return /^hatchery( and nursery)? feeds?$/i.test(t)?HNF:/^marine fish feeds?$/i.test(t)?"Marine Fish Feed":l;}

// ---- sameLbl ----
function sameLbl(a,b){return mudLbl(a)===mudLbl(b);}

// ---- lblGet ----
function lblGet(m,l){if(!m)return null;if(m[l])return m[l];const k=Object.keys(m).find(x=>sameLbl(x,l));return k?m[k]:null;}

// ---- stg ----
function stg(v){return v==="Hatchery"?"Hatchery and Nursery":(v||"");}

// ---- normItem ----
function normItem(p){let t=String(p||"").replace(/\s+/g," ").trim();t=t.replace(/^fish feed\s+/i,"").replace(/\s*\((hatchery|marine)( fish)? feed\)\s*$/i,"");const m=/^otohime\s+([a-z]\d)\b/i.exec(t);if(m)t="Otohime "+m[1].toUpperCase();return t.trim();}

// ---- fmKey ----
function fmKey(sup,item){return "FM-"+(String(sup||"")+"-"+String(item||"")).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,140);}

// ---- fmSg ----
function fmSg(d,l){const x=S.fmap&&S.fmap.get(fmKey(d&&d.supplier,normItem(l&&l.product)));const v=x&&fk(x.sg);return FEED_TYPES.includes(v)?v:"";}

// ---- lineSg ----
function lineSg(d,l){const v=fk(l&&l.sg);return FEED_TYPES.includes(v)?v:fmSg(d,l);}

// ---- feedMix ----
function feedMix(r){if(r.grp!=="Fish Feed")return null;const {d,idx}=cdLinesOf(r);if(!d||!idx.length||!idx.some(i=>lineSg(d,d.lines[i]||{})))return null;
  const def=prodOf(r),m={};idx.forEach(i=>{const l=d.lines[i];const k=lineSg(d,l)||def;m[k]=(m[k]||0)+lineKg(l);});return m;}

// ---- splitParts ----
function splitParts(r){const m=feedMix(r);if(!m)return null;const ks=Object.keys(m).filter(k=>m[k]>0);if(ks.length<2)return null;
  const tot=ks.reduce((a,k)=>a+m[k],0),q=num(r.qty);
  return ks.sort((a,b)=>a==="Marine Fish Feed"?-1:b==="Marine Fish Feed"?1:0).map(k=>{const f=m[k]/tot,o=Object.assign({},r,{id:r.id+"~"+(k===HNF?"H":"M"),splitOf:r.id,ftype:k,qty:r4(q*f),splitShare:f,desc:(r.desc||"")+" · "+k});
    ["dutyTotal","cid","pal","sscl","vat","cval","vatv","invfc"].forEach(x=>{if(r[x]!=null&&r[x]!=="")o[x]=num(r[x])*f;});return o;});}

// ---- singleSg ----
function singleSg(r){const m=feedMix(r);if(!m)return null;const ks=Object.keys(m).filter(k=>m[k]>0);return ks.length===1?ks[0]:null;}

// ---- calcRow ----
function calcRow(id){if(!id)return undefined;if(S.calcIdx){const x=S.calcIdx.get(id);if(x)return x;}return S.calc.find(x=>x.id===id);}

// ---- mxG ----
function mxG(r){return r.grp==="Fish Feed"?(r.prod||prodOf(r)):r.grp;}

// ---- canRows ----
function canRows(c,byId){const r=byId.get(c.importId);if(r)return [{r,q:num(c.qty),f:1}];const a=S.calloc&&S.calloc.get(c);if(a&&a.length){const tq=num(c.qty)||1;return a.map(x=>({r:byId.get(x.id),q:x.q,f:x.q/tq})).filter(x=>x.r);}
  const base=String(c.importId||"").split("~")[0],ps=[...byId.values()].filter(x=>x.splitOf===base);return ps.length?[{r:ps[0],q:num(c.qty),f:1}]:[];}

// ---- lineKg ----
function lineKg(l){const q=num(l.qty),u=String(l.unit||"").toLowerCase();if(["bag","tub","bucket","case","can","bottle","jar"].includes(u)){const m=/(\d+(?:\.\d+)?)\s*kg/i.exec(l.product||"");if(m)return q*num(m[1]);}return q;}

// ---- cdAssign ----
function cdAssign(d){const L=d.lines||[],out={};const regs=(d.regIds||[]).map(id=>S.imports.get(id)).filter(Boolean).sort((a,b)=>num(a.item)-num(b.item)||String(a.id).localeCompare(String(b.id)));
  if(L.some(l=>l.regId)){L.forEach((l,i)=>{const k=l.regId||(regs[0]&&regs[0].id);if(k)(out[k]=out[k]||[]).push(i);});return out;}
  if(regs.length<=1){if(regs[0])out[regs[0].id]=L.map((l,i)=>i);return out;}
  let i=0;regs.forEach((r,ri)=>{out[r.id]=[];if(ri===regs.length-1){while(i<L.length)out[r.id].push(i++);return;}let s=0;const q=num(r.qty);while(i<L.length&&s<q-0.001){s+=lineKg(L[i]);out[r.id].push(i++);}});return out;}

// ---- cdLinesOf ----
function cdLinesOf(r){const d=cdFor(r);if(!d)return {d:null,idx:[]};return {d,idx:(cdAssign(d)[r.id]||[])};}

// ---- cdIndex ----
function cdIndex(){const byImp=new Map(),byCd=new Map();for(const d of (S.cdocs||new Map()).values()){(d.regIds||[]).forEach(id=>byImp.set(id,d));const k=normP(d.cusdec);if(!byCd.has(k))byCd.set(k,[]);byCd.get(k).push(d);}S._cdi={byImp,byCd};}

// ---- cdFor ----
function cdFor(r){if(!r)return null;if(!S._cdi)cdIndex();const a=S._cdi.byImp.get(r.splitOf||r.id);if(a)return a;const l=S._cdi.byCd.get(normP(r.cusdec))||[];const y=String(r.date||"").slice(0,4);return l.find(d=>String(d.year)===y)||null;}

// ---- supOf ----
function supOf(r){if(r&&r.sup)return r.sup;const d=cdFor(r);return d&&d.supplier||"";}

// ---- subGrp ----
function subGrp(r){return r.grp==="Fish Feed"?prodOf(r):(r.grp||"");}

// ---- lineLabel ----
function lineLabel(r){if(r&&r.splitOf)return (r.lineId||r.splitOf)+"-"+(r.ftype===HNF?"H":"M");return r&&r.lineId?String(r.lineId):(r?r.id:"");}

// ---- setLineSg ----
async function setLineSg(docId,i,v){const d=S.cdocs.get(docId);if(!d)return;const lines=(d.lines||[]).map((l,j)=>j===i?Object.assign({},l,{sg:v}):l);
  try{await S.db.collection("cusdocs").doc(docId).update({lines,editedAt:new Date().toISOString(),editedBy:S.uid||""});toast(v?"Saved: "+v+" for this line.":"This line now follows the item map.","ok");}catch(e){handleWriteErr(e);toast("Could not save.","bad");}}

// ---- prodOf ----
function prodOf(r){if(r.grp!=="Fish Feed")return r.grp;const ft=fk(r.ftype);return FEED_TYPES.includes(ft)?ft:(/HATCHERY/i.test(r.desc||"")?HNF:"Marine Fish Feed");}

// ---- stdSub ----
function stdSub(m){if(!m||!m.grp)return "—";if(m.grp!=="Fish Feed")return m.grp;return (m.sub==="marine"||m.stage==="Grow-out"||/marine|grow-?out/i.test(m.mat||""))?"Marine Fish Feed":HNF;}

// ---- pkRates ----
function pkRates(st){if(!st||!Array.isArray(st.packing)||!st.packing.length)return null;if(_pkCache.has(st))return _pkCache.get(st);
  const out={},kg={};for(const sp of st.packing){const k=normP(sp.product);if(!k)continue;kg[k]=(kg[k]||0)+num(sp.outputKg);const o=out[k]||(out[k]={});for(const it of sp.items||[]){const h=it.hs||"";o[h]=(o[h]||0)+num(it.annualQty);}}
  for(const k in out){for(const h in out[k])out[k][h]=kg[k]>0?out[k][h]/kg[k]:0;}
  const r={rates:out,kg};_pkCache.set(st,r);return r;}

// ---- mudCands ----
function mudCands(c,invId,dt){
  const own=ownPlanned(invId);
  const v=dt?{date:dt}:(S.inv.get(invId)||{}), cu=UOMN(c.uom), uomOk=r=>!(c.grp==="Fish Feed"&&(cu==="KGM"||cu==="LTR"))||UOMN(r.uom)===cu;
  const byHs=c.basis==="packing";
  const all=S.calc.filter(r=>r.req==="Yes"&&(byHs?num(r.dsus)>=0&&!r.pending&&!/^(KGM|KGS?|KILO)/i.test(String(r.uom||"")):num(r.dsus)>0)&&(byHs?hsD(r.hs)===hsD(c.hs):(r.grp===c.grp&&uomOk(r)))).map(r=>Object.assign({},r,{avail:Math.max(0,num(r.bal))+num(own[r.id]),unit:r.qty>0?num(r.dsus)/num(r.qty):0,late:!!(v.date&&r.date&&r.date>v.date)}));
  const kindOk=r=>byHs||!c.kind||prodOf(r)===c.kind;
  all.forEach(r=>{r.kindOk=kindOk(r);});
  const match=r=>r.kindOk&&(byHs||!c.kw||normP(r.desc).includes(normP(c.kw)));
  let fifo=all.filter(r=>!r.late&&match(r)&&r.avail>0);
  return {all:all.sort((a,b)=>a.dn-b.dn),fifo:fifo.sort((a,b)=>a.dn-b.dn)};
}

// ---- fmItems ----
function fmItems(){
  const m=new Map();
  for(const d of S.cdocs.values()){const asg=cdAssign(d),owner={};Object.entries(asg).forEach(([rid,ix])=>ix.forEach(i=>owner[i]=rid));
    (d.lines||[]).forEach((l,i)=>{const o=S.imports.get(owner[i]);if(!o||o.grp!=="Fish Feed")return;const item=normItem(l.product);if(!item)return;const key=fmKey(d.supplier,item);
      const e=m.get(key)||{key,item,supplier:d.supplier||"",ents:new Set(),kg:0,lines:0,own:0};e.ents.add(d.cusdec);e.kg+=lineKg(l);e.lines++;if(FEED_TYPES.includes(fk(l.sg)))e.own++;m.set(key,e);});}
  for(const x of S.fmap.values()){if(!m.has(x._id))m.set(x._id,{key:x._id,item:x.item||"",supplier:x.supplier||"",ents:new Set(),kg:0,lines:0,own:0,onlyMap:true});}
  return [...m.values()].map(e=>Object.assign(e,{sg:(S.fmap.get(e.key)?fk(S.fmap.get(e.key).sg):"")||"",saved:S.fmap.has(e.key)}))
    .sort((a,b)=>a.supplier.localeCompare(b.supplier)||a.item.localeCompare(b.item,undefined,{numeric:true}));
}

// ---- renderFeedMap ----
function renderFeedMap(){
  const tb=$("fmTable")&&$("fmTable").tBodies[0];if(!tb)return;
  const all=fmItems(), q=($("fmText").value||"").trim().toLowerCase(), sh=$("fmShow").value, can=S.canWrite&&!!S.db;
  const rows=all.filter(e=>(!sh||(sh==="none"?!FEED_TYPES.includes(e.sg):e.sg===sh))&&(!q||(e.item+" "+e.supplier+" "+[...e.ents].join(" ")).toLowerCase().includes(q)));
  const nM=all.filter(e=>e.sg==="Marine Fish Feed").length,nH=all.filter(e=>e.sg===HNF).length,nN=all.length-nM-nH,unsaved=all.filter(e=>!e.saved).length;
  $("fmCount").textContent=all.length+" items · "+nM+" Marine Fish Feed · "+nH+" Hatchery and Nursery Feed · "+nN+" not mapped";
  const opt=(v,l,cur)=>'<option value="'+esc(v)+'"'+(cur===v?' selected':'')+'>'+esc(l)+'</option>';
  tb.innerHTML=rows.length?rows.map(e=>{const cur=FEED_TYPES.includes(e.sg)?e.sg:"";
    return '<tr'+(cur?'':' class="fmnone"')+'><td class="wrap">'+esc(e.item)+(e.onlyMap?' <span class="sub">(not on any invoice now)</span>':'')+'</td><td>'+esc(e.supplier)+'</td><td>'+(can?'<select class="sgsel" data-fm="'+esc(e.key)+'" aria-label="Sub group for '+esc(e.item)+'">'+opt("","— Not mapped —",cur)+opt("Marine Fish Feed","Marine Fish Feed",cur)+opt(HNF,HNF,cur)+'</select>':esc(cur||"Not mapped"))+'</td><td class="n">'+e.ents.size+'</td><td class="n">'+fx(e.kg,e.kg%1?2:0)+'</td><td class="wrap sub" style="max-width:360px">'+esc([...e.ents].sort((a,b)=>entNo(a)-entNo(b)).join(", "))+'</td><td class="n">'+(e.own?e.own+" of "+e.lines:"")+'</td></tr>';}).join(""):'<tr><td colspan="7" class="empty" style="text-align:left">'+(all.length?"No item matches.":"No fish feed invoices are attached yet.")+'</td></tr>';
  const sb=$("fmSave");sb.disabled=!can||!unsaved;sb.textContent=unsaved?"Save item list ("+unsaved+" new)":"Item list saved";
  $("fmNote").textContent="Items are grouped by supplier and item name as read from the invoices (\"Fish feed\" and bag sizes left out of the name). Entries named only in a CusDec description, with no invoice attached, are not listed: attach their invoices to map them.";
}

// ---- setFeedMap ----
async function setFeedMap(key,v){const e=fmItems().find(x=>x.key===key);if(!e)return;
  try{await S.db.collection("feedmap").doc(key).set({item:e.item,supplier:e.supplier,sg:v,at:new Date().toISOString(),by:S.uid||""});toast(v?e.item+" ("+e.supplier+") mapped to "+v+".":e.item+" is no longer mapped.","ok");}catch(err){handleWriteErr(err);toast("Could not save.","bad");}}

// ---- saveFeedList ----
async function saveFeedList(){const miss=fmItems().filter(e=>!e.saved);if(!miss.length)return;$("fmSave").disabled=true;
  try{for(const e of miss)await S.db.collection("feedmap").doc(e.key).set({item:e.item,supplier:e.supplier,sg:"",at:new Date().toISOString(),by:S.uid||""});toast("Saved "+miss.length+" item"+(miss.length===1?"":"s")+" to the list.","ok");}catch(err){handleWriteErr(err);toast("Could not save the list.","bad");}finally{renderFeedMap();}}

// ---- compute(): cancellation attribution to split parts (excerpt) ----
const calloc=new Map(), undL=[];
  for(const c of allCan()){const q=num(c.qty),pl=(c.status||"Completed")==="Planned";let id=c.importId;const base=String(id||"").split("~")[0];
    if(id!==base&&!partIds.has(id))id=base;
    if(parts[id]){const t=/hatch/i.test(c.item||"")?"H":/marine/i.test(c.item||"")?"M":null,pid=t&&partIds.has(id+"~"+t)?id+"~"+t:null;
      if(pid){(pl?plan:done)[pid]=((pl?plan:done)[pid]||0)+q;calloc.set(c,[{id:pid,q}]);}else{undL.push({c,id,q,pl});}continue;}
    (pl?plan:done)[id]=((pl?plan:done)[id]||0)+q;}
  for(const wantPl of [false,true])for(const u of undL){if(u.pl!==wantPl)continue;const ps=parts[u.id],bag=u.pl?plan:done,arr=[];let rem=u.q;
    for(const p of ps){if(rem<=0)break;const cap=Math.max(0,num(p.qty)-(done[p.id]||0)-(plan[p.id]||0)),t=Math.min(cap,rem);if(t>0){bag[p.id]=(bag[p.id]||0)+t;rem-=t;arr.push({id:p.id,q:t});}}
    if(rem>0){bag[ps[0].id]=(bag[ps[0].id]||0)+rem;const a0=arr.find(x=>x.id===ps[0].id);if(a0)a0.q+=rem;else arr.push({id:ps[0].id,q:rem});}
    calloc.set(u.c,arr);}
  S.calloc=calloc;

// ---- compute() (full, as published) ----
function compute(){
  buildLb();
  const asat=dnum(S.asat), period=num(S.period)||365;
  const done={}, plan={}, recs=[], parts={}, und={};
  for(const r of S.imports.values()){const sp=splitParts(r);if(sp){parts[r.id]=sp;recs.push(...sp);}else{const t=singleSg(r);recs.push(t?Object.assign({},r,{ftype:t}):r);}}
  const partIds=new Set(Object.values(parts).flat().map(x=>x.id));
  const calloc=new Map(), undL=[];
  for(const c of allCan()){const q=num(c.qty),pl=(c.status||"Completed")==="Planned";let id=c.importId;const base=String(id||"").split("~")[0];
    if(id!==base&&!partIds.has(id))id=base;
    if(parts[id]){const t=/hatch/i.test(c.item||"")?"H":/marine/i.test(c.item||"")?"M":null,pid=t&&partIds.has(id+"~"+t)?id+"~"+t:null;
      if(pid){(pl?plan:done)[pid]=((pl?plan:done)[pid]||0)+q;calloc.set(c,[{id:pid,q}]);}else{undL.push({c,id,q,pl});}continue;}
    (pl?plan:done)[id]=((pl?plan:done)[id]||0)+q;}
  for(const wantPl of [false,true])for(const u of undL){if(u.pl!==wantPl)continue;const ps=parts[u.id],bag=u.pl?plan:done,arr=[];let rem=u.q;
    for(const p of ps){if(rem<=0)break;const cap=Math.max(0,num(p.qty)-(done[p.id]||0)-(plan[p.id]||0)),t=Math.min(cap,rem);if(t>0){bag[p.id]=(bag[p.id]||0)+t;rem-=t;arr.push({id:p.id,q:t});}}
    if(rem>0){bag[ps[0].id]=(bag[ps[0].id]||0)+rem;const a0=arr.find(x=>x.id===ps[0].id);if(a0)a0.q+=rem;else arr.push({id:ps[0].id,q:rem});}
    calloc.set(u.c,arr);}
  S.calloc=calloc;
  const rows=recs.map(r=>{
    const qty=num(r.qty), req=r.req||"Yes", na=req==="No", pending=!!r.pending;
    const cqty=r4(done[r.id]||0), pqty=r4(plan[r.id]||0);
    const coded=r.cidc==="0"||r.palc==="0"||r.ssclc==="0";
    const dsus=(!coded&&r.dutyTotal!=null)?num(r.dutyTotal):(r.cidc==="0"?num(r.cid):0)+(r.palc==="0"?num(r.pal):0)+(r.ssclc==="0"?num(r.sscl):0);
    const vdef=r.vatc==="2"?num(r.vat):0, tsus=dsus+vdef;
    const dn=dnum(r.date), due=na?null:(r.exDate?dnum(r.exDate):dn+period);
    let bal,left,pct,osv,days,status,overdue;
    if(pending&&!na){bal=null;left=null;pct=null;osv=0;days=null;status="Details pending";overdue=false;}
    else{
      left=na?0:r4(qty-cqty); bal=na?0:r4(qty-cqty-pqty);
      pct=na||!qty?null:cqty/qty;
      osv=na||!qty?0:tsus*Math.max(left,0)/qty;
      r.__osd=na||!qty?0:dsus*Math.max(left,0)/qty;
      days=(!na&&left>0)?asat-dn:null;
      status=na?"Not applicable":left<0?"Over-cancelled":left===0?"Fully cancelled":bal<0?"Over-planned":bal===0?"Fully planned":cqty>0?"Partially cancelled":pqty>0?"Partly planned":"Open";
      overdue=!na&&left>0&&asat>due;
    }
    const tiep=String(r.cusdec||"").trim().toUpperCase().startsWith("S")||r.lineId==="Local";
    const ek=String(r.cusdec||"")+"|"+String(r.date||"").slice(0,4);
    return Object.assign({},r,{osd:r.__osd||0,prod:prodOf(r),qty,req,pending,cqty,pqty,dsus,vdef,tsus,bal,left,pct,osv,dn,due,days,status,overdue,tiep,ek});
  });
  rows.sort((a,b)=>a.dn-b.dn||String(a.cusdec).localeCompare(String(b.cusdec))||num(a.item)-num(b.item)||String(a.id).localeCompare(String(b.id)));
  const seq={};
  for(const r of rows){if(r.req!=="No"){const k=r.grp;seq[k]=(seq[k]||0)+1;r.fifo=seq[k];}else r.fifo=null;}
  S.calc=rows;
  S.calcIdx=new Map(rows.map(r=>[r.id,r]));for(const [id,ps] of Object.entries(parts)){const m=rows.find(x=>x.id===ps[0].id);if(m)S.calcIdx.set(id,m);}
  return rows;
}

// ---- mudCompute() (full, as published; packing claims use basis "packing") ----
function mudCompute(v){
  const st=S.std.docs.get(v.std)||stdFor(v.date), fcr=num(st&&st.fcr)||2, ok=(v.lines||[]).filter(l=>l.status==="OK");
  const g=new Map();for(const l of ok){const k=l.tiep;const r=g.get(k)||{desc:k,qty:0,yield:l.yield,whole:0};r.qty+=num(l.qty);r.whole+=num(l.raw);g.set(k,r);}
  const rows1=[...g.values()].map(r=>Object.assign(r,{ratio:fcr,rm:r.whole*fcr}));
  const whole=rows1.reduce((a,r)=>a+r.whole,0), boxes=(v.lines||[]).reduce((a,l)=>a+num(l.boxes),0)||num(v.pl&&v.pl.totBoxes);
  const hasPk=ok.some(l=>pkRates(S.std.docs.get(l.std)||st))||!!pkRates(st);
  const claims=stdMud(st).filter(c=>!(hasPk&&c.basis==="boxes")).map(c=>({label:mudLbl(c.label),hs:c.hs,uom:c.uom,grp:c.grp,kind:fk(c.kind)||"",kw:c.kw||"",basis:c.basis||"fish",per1000:num(c.per1000),exact:c.basis==="boxes"?boxes:whole*num(c.per1000)/1000})).map(c=>Object.assign(c,{req:c.basis==="boxes"?Math.round(c.exact):roundQ(c.exact)}));
  const pk=new Map();let pkKg=0;
  for(const l of ok){const R=pkRates(S.std.docs.get(l.std)||st);const rr=R&&R.rates[normP(l.tiep)];if(!rr)continue;pkKg+=num(l.qty);for(const h in rr){if(!(rr[h]>0))continue;const k=hsD(h);const e=pk.get(k)||{hs:h,exact:0};e.exact+=num(l.qty)*rr[h];pk.set(k,e);}}
  [...pk.values()].sort((a,b)=>pkHsOrder(a.hs)-pkHsOrder(b.hs)).forEach(e=>claims.push({label:pkLabel(e.hs),hs:e.hs,uom:"Nos",grp:"Packaging",kind:"",kw:"",basis:"packing",per1000:pkKg>0?e.exact/pkKg*1000:0,exact:e.exact,req:roundQ(e.exact)}));
  return {st,fcr,rows1,whole,qty:ok.reduce((a,l)=>a+num(l.qty),0),boxes,claims};
}


function pkLabel(hs){const f=PK_HS.find(x=>hsD(x[0])===hsD(hs));return f?f[1]:"Packing: HS "+hs;}

function pkHsOrder(hs){const i=PK_HS.findIndex(x=>hsD(x[0])===hsD(hs));return i<0?99:i;}

const hsD=v=>String(v||"").replace(/\D/g,"").slice(0,8);

const PK_HS=[["4819 1000","Packing: cartons & boxes"],["3923 2190","Packing: polyethylene bags & sheets"],["3923 2990","Packing: other plastic bags & pouches"],["3921 9096","Packing: printed film bags"],["3926 9090","Packing: styrofoam boxes"],["7607 1190","Packing: aluminium foil"],["3919 9010","Packing: labels & stickers"]];
