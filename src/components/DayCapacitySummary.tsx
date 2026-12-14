import React from 'react';
import type {dayCapacity} from '../domain/dayCapacity';
export function DayCapacitySummary({rows}:{rows:ReturnType<typeof dayCapacity>}){
 const capacity=rows.reduce((n,r)=>n+r.capacity,0), planned=rows.reduce((n,r)=>n+r.planned,0), unknown=rows.reduce((n,r)=>n+r.unknown,0), over=rows.some(r=>r.over);
 const hours=(n:number)=>`${(n/60).toFixed(1)}h`;
 return <><span className="day-capacity-bar" aria-label="Known scheduled time relative to net shift capacity"><span className={over?'over':''} style={{width:`${capacity?Math.min(100,planned/capacity*100):planned?100:0}%`}}/></span><span className="day-capacity-foot">{hours(planned)} / {hours(capacity)}</span><span className={'day-capacity-state'+(over?' over':'')}>{over?'Check line capacity':unknown?'Timing incomplete':!capacity?'No shift':`${hours(Math.max(0,capacity-planned))} remaining`}</span>{rows.map(r=><span key={r.line} className={'day-capacity-line'+(r.over?' over':'')}>{r.line}: {hours(r.planned)} / {hours(r.capacity)}{r.unknown?' ?':''}</span>)}</>;
}
