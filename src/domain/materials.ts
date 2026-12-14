import type { PlanningWeek, PlanningDatabase } from './types';
export const activities = ['Deboxing','Frozen removal','Root washing','Defrosting'] as const;
export type Activity = typeof activities[number];
export interface Material { code:string; description:string; unit:string; category:string; route:{activity:Activity; leadDays:number; rate:number|null}[]; minStock?:number|null; moq?:number|null; leadTimeDays?:number|null }
export interface Recipe { sku:string; stage:'Cutting'|'Press'|'Bottling'; basis:number; lines:{code:string; quantity:number}[] }
export interface Delivery { id:string; date:string; supplier:string; reference:string; code:string; quantity:number; unit:string; status:'Expected'|'Received'|'Delayed'|'Cancelled'; notes:string }
export interface PrepTask { id:string; date:string; code:string; activity:Activity; quantity:number; unit:string; actual:number; hours:number|null; source?:string; notes:string }
export interface MaterialConfig { materials:Material[]; recipes:Recipe[] }
export const emptyMaterials = ():MaterialConfig => ({materials:[],recipes:[]});
export const dateShift=(date:string,n:number)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
export function materialConfig(db:PlanningDatabase,w?:PlanningWeek):MaterialConfig{return w?.materialConfig ?? db.materialConfig ?? emptyMaterials()}
export function requirements(w:PlanningWeek,c:MaterialConfig){
 const rows=w.materials.map(x=>({code:x.materialCode,unit:x.unit,quantity:x.quantity,date:x.requiredDate||'',source:x.id})); const warnings:string[]=[];
 for(const r of w.runs.filter(x=>x.status!=='Blocked'&&(x.department==='Prep'||x.department==='Bottling'))){
 const stage=r.department==='Bottling'?'Bottling':r.resourceId==='Cutting Line'?'Cutting':r.resourceId==='Press'?'Press':null;if(!stage)continue;
 const recipe=c.recipes.find(x=>x.sku===r.skuCode&&x.stage===stage);if(!recipe){warnings.push(`${r.skuCode||'Unknown SKU'}: no ${stage} recipe`);continue;}
 const q=r.department==='Bottling'?r.quantityBottles:r.unitsPlanned??r.quantityBottles;const date=r.runDate||r.startAt?.slice(0,10)||'';
 if(q==null||!date){warnings.push(`${r.skuCode}: missing quantity/date`);continue;}
 for(const l of recipe.lines){const m=c.materials.find(x=>x.code===l.code);if(!m){warnings.push(`Unknown material ${l.code}`);continue;}rows.push({code:m.code,unit:m.unit,quantity:q/recipe.basis*l.quantity,date,source:r.id});}
 } return {rows,warnings:[...new Set(warnings)]};
}
export function suggestedTasks(w:PlanningWeek,c:MaterialConfig):PrepTask[]{return requirements(w,c).rows.flatMap(r=>{const m=c.materials.find(x=>x.code===r.code&&x.unit===r.unit);if(!m||!r.date)return [];return m.route.map((s,i)=>({id:`${r.source}:${r.code}:${s.activity}:${i}`,source:r.source,date:dateShift(r.date,-s.leadDays),code:r.code,activity:s.activity,quantity:r.quantity,unit:r.unit,actual:0,hours:s.rate? r.quantity/s.rate:null,notes:''}));});}
export interface BalanceDay { date:string; demand:number; incoming:number; expired:number; balance:number|null }
export interface BalanceRow { code:string; unit:string; opening:number|null; countedAt:string|null; stockNote:string; notEligible:number; days:BalanceDay[]; undated:number }

/** Latest stock count dated on or before the week's Monday. */
export function openingSnapshot(w:Pick<PlanningWeek,'snapshots'|'mondayDate'>){return [...w.snapshots].filter(s=>s&&Array.isArray(s.lines)&&s.countedAt<=w.mondayDate).sort((a,b)=>b.countedAt.localeCompare(a.countedAt)||String(b.importedAt||'').localeCompare(String(a.importedAt||'')))[0]}

/**
 * Indicative daily balance per material and unit.
 * Opening stock comes from the latest count on or before Monday. A confirmed
 * (complete) count with no line for a material means none on site; an
 * unconfirmed count, unknown eligibility or a count held in another unit gives
 * Unknown. Stock is used soonest-expiry first; whatever is left of a batch is
 * dropped the day after its expiry date. Deliveries are assumed additional to
 * the count.
 */
export function balances(w:PlanningWeek,c:MaterialConfig):BalanceRow[]{
 const req=requirements(w,c).rows.map(r=>{const m=c.materials.find(x=>x.code===r.code&&x.unit===r.unit);return {...r,date:r.date?dateShift(r.date,-Math.max(0,...(m?.route.map(s=>s.leadDays)||[]))):''}});
 const days=Array.from({length:7},(_,i)=>dateShift(w.mondayDate,i));const snap=openingSnapshot(w);const deliveries=w.deliveries||[];
 const keys=new Map<string,{code:string;unit:string}>();for(const x of [...req,...deliveries,...(snap?.lines||[]).map(x=>({code:x.materialCode,unit:x.unit}))])keys.set(JSON.stringify([x.code,x.unit]),{code:x.code,unit:x.unit});
 return [...keys.values()].map(k=>{
  const match=(x:{code:string;unit:string})=>x.code===k.code&&x.unit===k.unit;
  const lines=snap?.lines.filter(x=>x.materialCode===k.code&&x.unit===k.unit)||[];
  const otherUnit=!!snap&&!lines.length&&snap.lines.some(x=>x.materialCode===k.code);
  const confirmed=snap?.completenessStatus==='Confirmed';
  const eligibilityKnown=lines.every(x=>x.eligibility==='Eligible'||x.eligibility==='Not eligible');
  let stockNote='';
  if(!snap)stockNote='No stock count on or before Monday';
  else if(!confirmed)stockNote='Count not confirmed as complete';
  else if(otherUnit)stockNote=`Counted in ${[...new Set(snap.lines.filter(x=>x.materialCode===k.code).map(x=>x.unit))].join('/')}, not ${k.unit}`;
  else if(!eligibilityKnown)stockNote='Eligibility unknown for some batches';
  else if(!lines.length)stockNote='Not in count (none on site)';
  const known=!!snap&&confirmed&&!otherUnit&&eligibilityKnown;
  const notEligible=lines.filter(x=>x.eligibility!=='Eligible'||(!!x.bestBefore&&x.bestBefore<w.mondayDate)).reduce((n,x)=>n+x.quantity,0);
  type Lot={qty:number;exp:string};
  const lots:Lot[]=known?lines.filter(x=>x.eligibility==='Eligible'&&!(x.bestBefore&&x.bestBefore<w.mondayDate)).map(x=>({qty:x.quantity,exp:x.bestBefore||''})):[];
  const opening=known?lots.reduce((n,l)=>n+l.qty,0):null;
  const byExpiry=(a:Lot,b:Lot)=>(a.exp||'9999').localeCompare(b.exp||'9999');
  let deficit=0;
  const dayRows=days.map(date=>{
   const demand=req.filter(x=>match(x)&&(x.date===date||(date===days[0]&&x.date&&x.date<date))).reduce((s,x)=>s+x.quantity,0);
   const incoming=deliveries.filter(x=>match(x)&&x.date===date&&(x.status==='Expected'||x.status==='Received')).reduce((s,x)=>s+x.quantity,0);
   if(!known)return {date,demand,incoming,expired:0,balance:null};
   let expired=0;for(const l of lots)if(l.exp&&l.exp<date&&l.qty>0){expired+=l.qty;l.qty=0}
   if(incoming)lots.push({qty:incoming,exp:''});
   let need=demand;lots.sort(byExpiry);for(const l of lots){if(need<=0)break;const use=Math.min(l.qty,need);l.qty-=use;need-=use}
   deficit+=need;
   const balance=Math.round((lots.reduce((n,l)=>n+l.qty,0)-deficit)*1e6)/1e6;
   return {date,demand,incoming,expired:Math.round(expired*1e6)/1e6,balance};
  });
  return {...k,opening,countedAt:snap?.countedAt??null,stockNote,notEligible,days:dayRows,undated:req.filter(x=>match(x)&&!x.date).reduce((s,x)=>s+x.quantity,0)};
 });
}

// Validate new optional records while retaining compatibility with older backups.
export function validateMaterials(db:PlanningDatabase):void {
 const validNum=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 const date=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 for(const c of [db.materialConfig,...db.weeks.map(w=>w.materialConfig)]){
  if(c===undefined)continue;
  if(!c||!Array.isArray(c.materials)||!Array.isArray(c.recipes))throw Error('Invalid material configuration');
  if(new Set(c.materials.map(m=>m.code)).size!==c.materials.length)throw Error('Duplicate material code');
  for(const m of c.materials)if(!m.code||!m.unit||!Array.isArray(m.route)||m.route.some(r=>!activities.includes(r.activity)||!Number.isInteger(r.leadDays)||r.leadDays<0||r.leadDays>365||(r.rate!==null&&(!validNum(r.rate)||r.rate===0))))throw Error('Invalid preparation route');
  if(new Set(c.recipes.map(r=>JSON.stringify([r.sku,r.stage]))).size!==c.recipes.length)throw Error('Duplicate recipe');
  for(const r of c.recipes)if(!r.sku||!['Cutting','Press','Bottling'].includes(r.stage)||!validNum(r.basis)||r.basis===0||!Array.isArray(r.lines)||!r.lines.length||new Set(r.lines.map(l=>l.code)).size!==r.lines.length||r.lines.some(l=>!c.materials.some(m=>m.code===l.code)||!validNum(l.quantity)||l.quantity===0))throw Error('Invalid material recipe');
 }
 for(const w of db.weeks){
  if(w.deliveries!==undefined&&(!Array.isArray(w.deliveries)||w.deliveries.some(d=>!d.id||!date(d.date)||!d.code||!d.unit||!validNum(d.quantity)||!['Expected','Received','Delayed','Cancelled'].includes(d.status))))throw Error('Invalid deliveries');
  if(w.prepTasks!==undefined&&(!Array.isArray(w.prepTasks)||w.prepTasks.some(t=>!t.id||!date(t.date)||!t.code||!t.unit||!activities.includes(t.activity)||!validNum(t.quantity)||!validNum(t.actual)||(t.hours!==null&&!validNum(t.hours)))))throw Error('Invalid preparation tasks');
 }
}
