import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
const code=ts.transpileModule(readFileSync(new URL('../src/journeyTransfer.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
const {confirmedTransfer,startDeparture,arrivedAt,nextStageDeparture}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
function run(){return {id:'journey',status:'ready',error:null,version:1,journey_status:'active',current_stage_id:'s1',operation:{kind:'plan'},progress:{'s1:t1':{status:'completed'}},plan:{route_id:'route1',title:'原航线',stages:[{id:'s1',title:'起点',tasks:[{id:'t1'}]},{id:'s2',title:'下一站',tasks:[]},{id:'s3',title:'终点',tasks:[]}]}}}
test('initial load, refresh and repeated polling do not launch a transfer',()=>{
 const current=run()
 assert.equal(confirmedTransfer(null,current),null)
 assert.equal(confirmedTransfer(current,structuredClone(current)),null)
 assert.equal(confirmedTransfer({...current,plan:null},current),null)
 assert.equal(confirmedTransfer(current,{...current,id:'another'}),null)
})
test('a persisted advance launches only when the source tasks are resolved',()=>{
 const before=run(),after={...run(),current_stage_id:'s2',status:'running',operation:{kind:'expand'}}
 assert.equal(confirmedTransfer(before,after)?.kind,'stage')
 assert.equal(confirmedTransfer(before,after)?.toTitle,'下一站')
 assert.equal(confirmedTransfer({...before,progress:{}},{...after,progress:{}}),null)
 assert.equal(confirmedTransfer(after,{...after,status:'ready',version:2}),null)
})
test('coalesced companion updates and skipped tasks follow the saved server position',()=>{
 const before={...run(),progress:{}},after={...run(),current_stage_id:'s2'}
 assert.equal(confirmedTransfer(before,after)?.kind,'stage')
 assert.equal(confirmedTransfer(before,{...after,progress:{'s1:t1':{status:'skipped'}}})?.kind,'stage')
})
test('switching routes waits for a new committed plan, including custom directions',()=>{
 const before=run(),after={...run(),version:2,plan:{...run().plan,route_id:'custom-route',title:'新的探索方向'}}
 assert.equal(confirmedTransfer(before,after)?.kind,'route')
 assert.equal(confirmedTransfer(before,after)?.toTitle,'新的探索方向')
 assert.equal(confirmedTransfer(before,{...after,status:'running'}),null)
 assert.equal(confirmedTransfer(before,{...after,status:'failed',error:'规划失败'}),null)
 assert.equal(confirmedTransfer(before,{...before,status:'running'}),null)
})
test('revisions, final completion and stale versions never invent a departure',()=>{
 const before=run()
 assert.equal(confirmedTransfer(before,{...run(),current_stage_id:'s2',operation:{kind:'revise'},version:2}),null)
 assert.equal(confirmedTransfer(before,{...run(),journey_status:'completed'}),null)
 assert.equal(confirmedTransfer({...before,version:3},{...run(),current_stage_id:'s2',version:2}),null)
})

test('first choice can depart without a plan; only the chosen committed route unlocks arrival',()=>{
 const initial={...run(),plan:null,candidates:[{id:'c1',title:'一号'},{id:'c2',title:'二号',stage_count:5}]}
 const request=startDeparture(initial,'c2','','click')
 assert.equal(request.flight.toTitle,'二号')
 assert.equal(request.flight.toCandidateId,'c2')
 assert.equal(request.flight.fromIndex,-1)
 assert.equal(request.flight.stageCount,5)
 const target={...run(),selection:{route_id:'route2',candidate_id:'c2'},plan:{...run().plan,route_id:'route2',candidate_id:'c2'}}
 assert.equal(arrivedAt(request,target),false)
 const acknowledged={...request,expectedRoute:'route2'}
 assert.equal(arrivedAt(acknowledged,{...target,status:'running'}),false)
 assert.equal(arrivedAt(acknowledged,{...target,plan:{...target.plan,route_id:'old'}}),false)
 assert.equal(arrivedAt(acknowledged,{...target,plan:{...target.plan,candidate_id:'c1'}}),false)
 assert.equal(arrivedAt(acknowledged,{...target,error:'retry'}),false)
 assert.equal(arrivedAt(acknowledged,{...target,current_stage_id:'missing'}),false)
 assert.equal(arrivedAt(acknowledged,target),true)
})
test('custom journeys match their persisted route even with identical display titles',()=>{
 const source={...run(),candidates:[],plan:{...run().plan,candidate_id:'c2'},current_stage_id:'s2'}
 const click=startDeparture(source,null,'自定义探索','click')
 assert.equal(click.flight.fromIndex,1)
 assert.equal(click.flight.fromCandidateId,'c2')
 assert.equal(click.flight.toTitle,'自定义探索')
 const request={...click,expectedRoute:'custom-a'}
 const next={...source,plan:{...source.plan,candidate_id:null,route_id:'custom-a'},selection:{candidate_id:null,route_id:'custom-a'}}
 assert.equal(arrivedAt(request,next),true)
 assert.equal(arrivedAt(request,{...next,selection:{...next.selection,route_id:'custom-b'}}),false)
})

test('custom departures use their saved stage count before the destination plan arrives',()=>{
 const source={...run(),candidates:[],planned_routes:[
  {route_id:'a',candidate_id:null,custom_goal:'技能  练习',stage_count:5},
  {route_id:'b',candidate_id:null,custom_goal:'科研',stage_count:6},
 ]}
 assert.equal(startDeparture(source,null,'技能 练习','click').flight.stageCount,5)
 assert.equal(startDeparture(source,null,'科研','click','b').flight.stageCount,6)
 assert.equal(startDeparture(source,null,'新航线','click').flight.stageCount,4)
})


test('boarding skips completed stages and waits for the saved tasks of this route and destination',()=>{
 const current=run()
 current.plan.stages[1].already_completed=true
 const departure=nextStageDeparture(current)
 assert.equal(departure.flight.toStageId,'s3')
 assert.equal(arrivedAt(departure,current),false)
 const landed={...current,current_stage_id:'s3'}
 assert.equal(arrivedAt(departure,landed),false)
 landed.plan.stages[2].tasks=[{id:'t3'}]
 assert.equal(arrivedAt(departure,landed),true)
 assert.equal(arrivedAt(departure,{...landed,plan:{...landed.plan,route_id:'other'}}),false)
 assert.equal(arrivedAt(departure,{...landed,error:'failed'}),false)
 assert.equal(nextStageDeparture(landed),null)
})
