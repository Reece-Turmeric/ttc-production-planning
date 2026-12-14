import {describe,it,expect} from 'vitest';
import {blank,createWeek} from '../src/domain/planner';
import {balances,requirements,suggestedTasks,type MaterialConfig} from '../src/domain/materials';
import {prepBottlingReview} from '../src/domain/pressing';
import type {ScheduleRun} from '../src/domain/types';
const c:MaterialConfig={materials:[{code:'G',description:'Ginger',unit:'kg',category:'Ingredient',route:[{activity:'Root washing',leadDays:1,rate:100}]}],recipes:[{sku:'S',stage:'Cutting',basis:500,lines:[{code:'G',quantity:10}]}]};
const week=()=>createWeek(blank(),'2026-12-14');
const run=(id:string,department:ScheduleRun['department'],resourceId:string,startAt:string,finishAt:string,q:number):ScheduleRun=>({id,weekId:'w',revision:1,modifiedAt:'',modifiedBy:'',department,resourceId,skuCode:'S',startAt,finishAt,quantityBottles:q,unitsPlanned:q});
describe('material planning',()=>{
 it('scales recipes and schedules preparation before demand',()=>{const w=week();w.runs=[run('a','Prep','Cutting Line','2026-12-16T08:00','2026-12-16T10:00',1000)];expect(requirements(w,c).rows[0].quantity).toBe(20);expect(suggestedTasks(w,c)[0]).toMatchObject({date:'2026-12-15',hours:0.2});});
 it('flags interim shortage despite later receipt',()=>{const w=week();w.runs=[run('a','Prep','Cutting Line','2026-12-16T08:00','2026-12-16T10:00',1000)];w.snapshots=[{id:'s',countedAt:w.mondayDate,source:'test',completenessStatus:'Confirmed',lines:[{materialCode:'G',quantity:10,unit:'kg',eligibility:'Eligible'}]}];w.deliveries=[{id:'d',date:'2026-12-17',code:'G',unit:'kg',quantity:30,status:'Expected',supplier:'',reference:'',notes:''}];expect(balances(w,c)[0].days[1].balance).toBe(-10);expect(balances(w,c)[0].days[3].balance).toBe(20);});
 it('preserves unknown opening stock',()=>{const w=week();w.runs=[run('a','Prep','Cutting Line','2026-12-16T08:00','2026-12-16T10:00',1000)];expect(balances(w,c)[0].opening).toBeNull()});
 it('checks cumulative pressing against each bottling start',()=>{const w=week();w.runs=[run('a','Prep','Press','2026-12-14T08:00','2026-12-14T10:00',5000),run('b','Bottling','Line 4','2026-12-15T08:00','2026-12-15T10:00',20000),run('c','Prep','Press','2026-12-16T08:00','2026-12-16T10:00',25000),run('d','Bottling','Line 4','2026-12-17T08:00','2026-12-17T10:00',10000)];expect(prepBottlingReview(w,'S').state).toBe('late')});
});
