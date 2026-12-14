import {describe,it,expect} from 'vitest';
import {dayCapacity} from '../src/domain/dayCapacity';
import type {ScheduleRun} from '../src/domain/types';
const day='2026-12-14';
const run=(start:string,finish:string,resourceId='Line A')=>({resourceId,startAt:day+'T'+start,finishAt:day+'T'+finish,changeover:0} as ScheduleRun);
const shift=()=>({start:'08:00',end:'16:00',breaks:'12:00-12:30'});
const calc=(runs:ScheduleRun[])=>dayCapacity(day,['Line A','Line B'],runs,shift,r=>r.resourceId||'Unassigned');
describe('daily capacity cards',()=>{
 it('subtracts breaks from capacity and scheduled time',()=>{const rows=calc([run('08:00','16:00')]);expect(rows[0].capacity).toBe(450);expect(rows[0].planned).toBe(450);expect(rows[0].over).toBe(false)});
 it('flags overloaded resource even with spare capacity elsewhere',()=>{const rows=calc([run('08:00','17:00')]);expect(rows[0].over).toBe(true);expect(rows[1].planned).toBe(0)});
 it('flags overlapping runs',()=>{expect(calc([run('08:00','10:00'),run('09:00','11:00')])[0].over).toBe(true)});
 it('marks unscheduled runs unknown',()=>{expect(calc([{resourceId:'Line A'} as ScheduleRun])[0].unknown).toBe(1)});
});
