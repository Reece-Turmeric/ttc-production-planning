import {botBreaks,botMinutes} from './bottling';
import type {ScheduleRun} from './types';
export type Shift={start?:string;end?:string;breaks?:string};
export function dayCapacity(day:string, lines:string[], runs:ScheduleRun[], shiftFor:(line:string)=>Shift, lineFor:(r:ScheduleRun)=>string){
 const midnight=Date.parse(day+'T00:00:00Z');
 const minute=(s?:string|null)=>s? (Date.parse(s.slice(0,16)+'Z')-midnight)/60000:NaN;
 const resources=[...new Set([...lines,...runs.map(lineFor)])];
 return resources.map(line=>{
  const shift=shiftFor(line), start=botMinutes(shift.start), end=botMinutes(shift.end);
  const breaks=botBreaks(shift.breaks);
  const net=(a:number,b:number)=>{let n=Math.max(0,b-a),last=a;for(const [x,y] of breaks){const lo=Math.max(a,x,last),hi=Math.min(b,y);if(hi>lo){n-=hi-lo;last=hi}}return n};
  const capacity=start!==null&&end!==null&&end>start?net(start,end):0;
  let planned=0, unknown=0, outside=false;const intervals:number[][]=[];
  for(const r of runs.filter(r=>lineFor(r)===line)){
   const a=minute(r.startAt),b=minute(r.finishAt),change=r.changeover;
   if(!Number.isFinite(a)||!Number.isFinite(b)||b<a){unknown++;continue;}
   planned+=net(a,b)+Math.max(0,change??0); intervals.push([a,b]);
   if(start===null||end===null||a<start||b>end)outside=true;
  }
  intervals.sort((a,b)=>a[0]-b[0]);let last=-Infinity;for(const [a,b] of intervals){if(a<last)outside=true;last=Math.max(last,b)}
  return {line,capacity,planned,unknown,outside,over:outside||planned>capacity};
 });
}
