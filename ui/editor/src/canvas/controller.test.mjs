import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvasController} from './controller.mjs';
import {screen} from './precision.mjs';
const camera={s:.01,x:30,y:20};
const symbols=[
 {component_id:'R1',origin_um:[10000,10000],rotation_deg:0,mirror_x:false,pins:[{physical_pin_number:'2',at_um:[0,0],side:'right'}]},
 {component_id:'C1',origin_um:[40000,10000],rotation_deg:0,mirror_x:false,pins:[{physical_pin_number:'1',at_um:[0,0],side:'left'}]}
];
const loc=(p,button=0,pointerId=1)=>({...screen(p,camera),button,pointerId});
const make=(tool='wire',onIntent=i=>log.push(i),scene={symbols,wires:[],junctions:[]},wireSnapshot={project_id:'toy',source_topology_hash:'locked',revision:2,wires:[]})=>{
 return createCanvasController({tool,scene,wireSnapshot,camera,gridUm:1000,snapEnabled:true,onIntent});
};
let log=[];
test('start at genuine pin then another pin emits signed ids without adding Net',()=>{
 log=[];const c=make();
 assert.equal(c.down(loc([10000,10000])),true);
 assert.deepEqual(c.getState().draft.source,{component_id:'R1',physical_pin_number:'2'});
 c.move(loc([25000,20000]));
 assert.equal(c.down(loc([40000,10000])),true);
 assert.deepEqual(log.map(x=>x.kind),['beginWire','commitWire']);
 assert.deepEqual(log[1].target.pin,{component_id:'C1',physical_pin_number:'1'});
 assert.equal(c.getState().draft,null);
});
test('wrong-net commit error retains draft for correction without partial mutation',()=>{
 log=[];const c=make('wire',i=>{if(i.kind==='commitWire')throw Error('NET_CONFLICT');log.push(i)});
 c.down(loc([10000,10000]));
 assert.throws(()=>c.down(loc([40000,10000])),/NET_CONFLICT/);
 assert.equal(c.getState().draft.source.component_id,'R1');
 assert.equal(log.length,1);
});
test('wire blank click adds bend; Escape cancels without topology command',()=>{
 log=[];const c=make();c.down(loc([10000,10000]));c.move(loc([22000,17000]));c.down(loc([22000,17000]));
 assert.deepEqual(c.getState().draft.bends_um,[[22000,17000]]);
 assert.equal(c.key('Escape'),true);
 assert.deepEqual(log.map(i=>i.kind),['beginWire','cancelWire']);
 assert.equal(c.getState().draft,null);
});
test('Enter creates tagged free endpoint and snap off preserves exact µm',()=>{
 log=[];const c=make();c.down(loc([10000,10000]));
 c.setContext({snapEnabled:false});
 c.move(loc([23800,14500]));c.key('Enter');
 assert.equal(log[1].kind,'commitWire');
 assert.equal(log[1].target.kind,'free');
 assert.deepEqual(log[1].target.at_um,[23800,14500]);
});
test('interior drag emits revision-locked segment token, other pointer cannot steal',()=>{
 log=[];
 const vertices=[{id:'v0',at_um:[0,0]},{id:'v1',at_um:[7000,0]},{id:'v2',at_um:[7000,5000]},{id:'v3',at_um:[14000,5000]}];
 const wire={id:'W',net_id:'N',vertices,segments:[{id:'s0',from_vertex_id:'v0',to_vertex_id:'v1'},{id:'s1',from_vertex_id:'v1',to_vertex_id:'v2'},{id:'s2',from_vertex_id:'v2',to_vertex_id:'v3'}]};
 const scene={symbols:[],wires:[wire],junctions:[]};const snap={project_id:'toy',source_topology_hash:'locked',revision:27,wires:[wire]};
 const c=make('select',i=>log.push(i),scene,snap);
 assert.equal(c.down(loc([7000,2500])),true);
 assert.equal(c.move(loc([9000,2500],0,2)),false);
 assert.equal(c.up(loc([10000,2500],0,2)),false);
 assert.equal(c.up(loc([10000,2500])),true);
 assert.equal(log.at(-1).kind,'moveSegment');
 assert.equal(log.at(-1).token.base_revision,27);
 assert.equal(log.at(-1).token.segment_id,'s1');
 assert.equal(log.at(-1).delta_um,3000);
});
test('pan does not mutate source signed coordinates',()=>{
 log=[];const c=make('pan');c.down(loc([10000,10000]));c.move(loc([12000,11000]));c.up(loc([12000,11000]));
 assert.deepEqual(c.getState().camera,{s:.01,x:50,y:30});
 assert.equal(log.length,0);
});

test('visual symbol drag emits signed revision-locked placement intent, not a Net edit',()=>{
 log=[];
 const shape={symbols:[{
   instance_id:'S-R1',component_id:'R1',origin_um:[10000,10000],rotation_deg:0,
   mirror_x:false,pins:[],strokes:[{from_um:[-2000,-1000],to_um:[2000,-1000]}]
 }],wires:[],junctions:[]};
 const current={project_id:'toy',source_topology_hash:'locked',revision:42,wires:[]};
 const c=make('select',i=>log.push(i),shape,current);
 assert.equal(c.down(loc([10000,9000])),true);
 assert.equal(log[0].kind,'select');
 assert.equal(log[0].target.instance_id,'S-R1');
 assert.equal(c.up(loc([13000,13000])),true);
 assert.deepEqual(log.at(-1),{kind:'moveInstance',component_id:'R1',instance_id:'S-R1',
   delta_um:[3000,4000],base_revision:42});
 assert.equal(c.getState().selected.instance_id,'S-R1');
 assert.equal(c.key('r'),true);
 assert.deepEqual(log.at(-1),{kind:'rotateInstance',component_id:'R1',
   instance_id:'S-R1',base_revision:42});
});
test('ambiguous overlapping symbol ink fails closed and never begins component drag',()=>{
 log=[];
 const symbol={
   instance_id:'S-1',component_id:'C1',origin_um:[20000,30000],rotation_deg:0,
   mirror_x:false,pins:[],strokes:[{from_um:[-1000,0],to_um:[1000,0]}]
 };
 const scene={symbols:[symbol,{...symbol,instance_id:'S-2',component_id:'C2'}],wires:[],junctions:[]};
 const c=make('select',i=>log.push(i),scene,{project_id:'toy',source_topology_hash:'locked',revision:1,wires:[]});
 c.down(loc([20000,30000]));
 assert.equal(log[0].kind,'select');
 assert.equal(log[0].target.kind,'ambiguous-symbol');
 c.up(loc([25000,30000]));
 assert.equal(log.some(i=>i.kind==='moveInstance'),false);
});

test('host boolean rejection retains signed draft and permits corrected target without a new source click',()=>{
 log=[];let attempts=0;
 const c=make('wire',intent=>{
  log.push(intent);
  if(intent.kind==='commitWire'&&++attempts===1)return false;
 });
 assert.equal(c.down(loc([10000,10000])),true);
 assert.equal(c.down(loc([40000,10000])),false);
 assert.deepEqual(c.getState().draft.source,{component_id:'R1',physical_pin_number:'2'});
 assert.equal(c.down(loc([40000,10000])),true);
 assert.equal(c.getState().draft,null);
 assert.equal(log.filter(i=>i.kind==='beginWire').length,1);
 assert.equal(log.filter(i=>i.kind==='commitWire').length,2);
});
test('host rejects initial pin or free-end and no phantom connection/draft completion occurs',()=>{
 const blocked=make('wire',i=>i.kind==='beginWire'?false:true);
 assert.equal(blocked.down(loc([10000,10000])),false);
 assert.equal(blocked.getState().draft,null);
 const one=make('wire',i=>i.kind==='commitWire'?false:true);
 one.down(loc([10000,10000]));
 one.move(loc([24000,17000]));
 assert.equal(one.key('Enter'),false);
 assert.equal(one.getState().draft.source.component_id,'R1');
 assert.equal(one.key('Escape'),true);
 assert.equal(one.getState().draft,null);
});

test('explicit junction tool emits two signed segment IDs and CAS revision only on ambiguous X click',()=>{
 log=[];
 const horizontal={id:'H',net_id:'N',vertices:[{id:'h0',at_um:[0,5000]},{id:'h1',at_um:[10000,5000]}],
  segments:[{id:'hs',from_vertex_id:'h0',to_vertex_id:'h1'}]};
 const vertical={id:'V',net_id:'N',vertices:[{id:'v0',at_um:[5000,0]},{id:'v1',at_um:[5000,10000]}],
  segments:[{id:'vs',from_vertex_id:'v0',to_vertex_id:'v1'}]};
 const snap={project_id:'toy',source_topology_hash:'source',revision:71,wires:[horizontal,vertical]};
 const c=make('junction',i=>{log.push(i);return true;},
  {symbols:[],wires:[horizontal,vertical],junctions:[]},snap);
 assert.equal(c.down(loc([5000,5000])),true);
 assert.deepEqual(log[0],{kind:'createJunction',
  selected_segments:[{wire_id:'H',segment_id:'hs'},{wire_id:'V',segment_id:'vs'}],
  base_revision:71});
 assert.equal(snap.wires.length,2);
 assert.equal(snap.revision,71);
});
test('explicit junction tool on ordinary stroke refuses to invent a branch or Net',()=>{
 log=[];
 const wire={id:'H',net_id:'N',vertices:[{id:'v0',at_um:[0,5000]},{id:'v1',at_um:[10000,5000]}],
  segments:[{id:'h0',from_vertex_id:'v0',to_vertex_id:'v1'}]};
 const c=make('junction',i=>log.push(i),{symbols:[],wires:[wire],junctions:[]},
  {project_id:'toy',source_topology_hash:'source',revision:1,wires:[wire]});
  assert.equal(c.down(loc([5000,5000])),true);
  assert.deepEqual(log,[{kind:'rejectJunction',reason:'JUNCTION_SELECTION_REQUIRED'}]);
  assert.equal(c.getState().draft,null);
});

const pair=[
 {instance_id:'I-R1',component_id:'R1',origin_um:[10000,10000],rotation_deg:0,mirror_x:false,
  pins:[{physical_pin_number:'1',at_um:[-8000,0],side:'left'}],
  strokes:[{from_um:[-2000,0],to_um:[2000,0]}]},
 {instance_id:'I-C1',component_id:'C1',origin_um:[40000,10000],rotation_deg:0,mirror_x:false,
  pins:[{physical_pin_number:'1',at_um:[-10000,0],side:'left'}],
  strokes:[{from_um:[-2000,0],to_um:[2000,0]}]}
];
const pairScene={symbols:pair,wires:[],junctions:[]};
const pairSnap={project_id:'toy',source_topology_hash:'locked',revision:42,wires:[]};
test('ctrl/shift click extends and trims group selection without starting a drag',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 c.syncSymbolSelection('I-R1');
 assert.equal(c.getState().selected.instance_id,'I-R1');
 assert.equal(c.down({...loc([40000,10000]),ctrlKey:true}),true);
 assert.deepEqual(log,[{kind:'selectGroup',instance_ids:['I-R1','I-C1'],base_revision:42}]);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 assert.equal(c.getState().selected,null);
 assert.equal(c.getState().drag,null);
 assert.equal(c.down({...loc([40000,10000]),shiftKey:true}),true);
 assert.deepEqual(log.at(-1),{kind:'selectGroup',instance_ids:['I-R1'],base_revision:42});
 assert.deepEqual(c.getState().selectedGroup,[]);
 assert.equal(c.getState().selected.instance_id,'I-R1');
 const refused=make('select',i=>i.kind==='selectGroup'?false:true,pairScene,pairSnap);
 refused.syncSymbolSelection('I-R1');
 assert.equal(refused.down({...loc([40000,10000]),ctrlKey:true}),false);
 assert.deepEqual(refused.getState().selectedGroup,[]);
 assert.equal(refused.getState().selected.instance_id,'I-R1');
});
test('syncSymbolSelection reconciles host-owned selection with the physical sheet',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 c.syncSymbolSelection('I-R1',false,['I-R1','I-C1']);
 assert.equal(c.getState().selected,null);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 c.syncSymbolSelection('I-R1',false,['I-R1','I-C1','I-R1','ghost']);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 assert.equal(c.getState().selected,null);
 c.syncSymbolSelection('I-R1',false,['I-R1','ghost']);
 assert.deepEqual(c.getState().selectedGroup,[]);
 assert.equal(c.getState().selected.instance_id,'I-R1');
 c.syncSymbolSelection('I-R1');
 assert.equal(c.getState().selected.instance_id,'I-R1');
 c.syncSymbolSelection(null,false,['I-R1','I-C1']);
 assert.equal(c.getState().selected,null);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 c.setContext({scene:{symbols:[pair[0]],wires:[],junctions:[]}});
 assert.deepEqual(c.getState().selectedGroup,['I-R1']);
 c.syncSymbolSelection('I-R1');
 assert.equal(c.getState().selected.instance_id,'I-R1');
 assert.deepEqual(c.getState().selectedGroup,[]);
 c.setContext({scene:{symbols:[pair[1]],wires:[],junctions:[]}});
 assert.equal(c.getState().selected,null);
 assert.equal(log.length,0);
});
test('blank drag draws a marquee and emits selectGroup only for a complete symbol box',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 assert.equal(c.down(loc([1000,4000])),true);
 assert.deepEqual(log,[{kind:'select',target:null}]);
 assert.deepEqual(c.getState().drag,{kind:'marquee',pointerId:1});
 assert.deepEqual(c.marqueePreview(),{x:40,y:60,width:0,height:0});
 c.move(loc([25000,10000]));
 assert.deepEqual(c.marqueePreview(),{x:40,y:60,width:240,height:60});
 c.move(loc([44000,16000]));
 assert.deepEqual(c.marqueePreview(),{x:40,y:60,width:430,height:120});
 assert.equal(c.up(loc([44000,16000])),true);
 assert.deepEqual(log.at(-1),{kind:'selectGroup',instance_ids:['I-R1','I-C1'],base_revision:42});
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 assert.equal(c.getState().selected,null);
 assert.equal(c.getState().drag,null);
 const single=make('select',i=>log.push(i),pairScene,pairSnap);
 single.down(loc([1000,4000]));
 single.move(loc([15000,16000]));
 single.up(loc([15000,16000]));
 assert.deepEqual(log.at(-1),{kind:'selectGroup',instance_ids:['I-R1'],base_revision:42});
 assert.deepEqual(single.getState().selectedGroup,[]);
 assert.equal(single.getState().selected.instance_id,'I-R1');
 log=[];
 const click=make('select',i=>log.push(i),pairScene,pairSnap);
 click.down(loc([7000,5000]));click.up(loc([7000,5000]));
 assert.deepEqual(log.filter(i=>i.kind==='selectGroup'),[]);
 assert.deepEqual(click.getState().selectedGroup,[]);
 log=[];
 const stale=make('select',i=>log.push(i),pairScene,pairSnap);
 stale.down(loc([1000,4000]));
 stale.setContext({wireSnapshot:{...pairSnap,revision:43}});
 stale.move(loc([44000,16000]));
 stale.up(loc([44000,16000]));
 assert.deepEqual(log.filter(i=>i.kind==='selectGroup'),[]);
 assert.equal(stale.getState().drag,null);
});
test('dragging one selected member emits a single revision-locked moveGroup for the whole group',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 c.syncSymbolSelection('I-R1',false,['I-R1','I-C1']);
 assert.equal(c.down(loc([40000,10000])),true);
 assert.deepEqual(c.getState().drag,{kind:'group',pointerId:1});
 assert.equal(log.length,0);
 assert.equal(c.groupDragPreview(),null);
 c.move(loc([43000,14000]));
 assert.deepEqual(c.groupDragPreview(),{instance_ids:['I-R1','I-C1'],delta_um:[3000,4000]});
 assert.equal(c.up(loc([43000,14000])),true);
 assert.deepEqual(log,[{kind:'moveGroup',instance_ids:['I-R1','I-C1'],delta_um:[3000,4000],base_revision:42}]);
 assert.equal(c.getState().drag,null);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 c.down(loc([40000,10000]));c.up(loc([40000,10000]));
 assert.equal(log.length,1);
 c.down(loc([40000,10000]));
 c.setContext({wireSnapshot:{...pairSnap,revision:43}});
 c.move(loc([43000,14000]));
 assert.equal(c.groupDragPreview(),null);
 c.up(loc([43000,14000]));
 assert.equal(log.length,1);
 assert.equal(c.getState().drag,null);
});
test('contextSelect resolves symbol, selected group and blank without drags or wire guesses',()=>{
 log=[];
 const wire={id:'H',net_id:'N',vertices:[{id:'v0',at_um:[0,5000]},{id:'v1',at_um:[10000,5000]}],
  segments:[{id:'h0',from_vertex_id:'v0',to_vertex_id:'v1'}]};
 const scene={symbols:pair,wires:[wire],junctions:[]};
 const c=make('select',i=>log.push(i),scene,pairSnap);
 c.syncSymbolSelection(null,false,['I-R1','I-C1']);
 assert.equal(c.contextSelect(loc([40000,10000],2)),'group');
 assert.equal(log.length,0);
 assert.deepEqual(c.getState().selectedGroup,['I-R1','I-C1']);
 assert.equal(c.contextSelect(loc([7000,8000],2)),'blank');
 assert.deepEqual(log.at(-1),{kind:'select',target:null});
 assert.deepEqual(c.getState().selectedGroup,[]);
 assert.equal(c.getState().selected,null);
 assert.equal(c.contextSelect(loc([40000,10000],2)),'symbol');
 assert.deepEqual(log.at(-1),{kind:'select',target:{kind:'symbol',instance_id:'I-C1',component_id:'C1',distance_px:0}});
 assert.equal(c.getState().selected.instance_id,'I-C1');
 const before=log.length;
 assert.equal(c.contextSelect(loc([5000,5000],2)),null);
 assert.equal(log.length,before);
 c.setContext({tool:'wire'});
 assert.equal(c.contextSelect(loc([40000,10000],2)),null);
 assert.equal(c.contextSelect(loc([7000,8000],2)),null);
 assert.equal(log.length,before);
 c.setContext({tool:'select'});
 assert.equal(c.down(loc([10000,10000])),true);
 const during=log.length;
 assert.equal(c.getState().drag.kind,'symbol');
 assert.equal(c.contextSelect(loc([7000,8000],2)),null);
 assert.equal(log.length,during);
 assert.equal(c.getState().drag.kind,'symbol');
 assert.equal(c.up(loc([10000,10000])),true);
 const ambiguous={symbols:[pair[0],{...pair[0],instance_id:'I-R1b'}],wires:[],junctions:[]};
 const amb=make('select',i=>log.push(i),ambiguous,pairSnap);
 const ambBefore=log.length;
 assert.equal(amb.contextSelect(loc([10000,10000],2)),null);
 assert.equal(log.length,ambBefore);
 const refused=make('select',i=>i.kind==='select'?false:true,pairScene,pairSnap);
 refused.syncSymbolSelection(null,false,['I-R1','I-C1']);
 assert.equal(refused.contextSelect(loc([7000,8000],2)),null);
 assert.deepEqual(refused.getState().selectedGroup,['I-R1','I-C1']);
 assert.equal(refused.getState().selected,null);
});
test('Delete and rotate stay disabled for multi-selection or active drags; Escape clears group',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 c.syncSymbolSelection('I-R1',false,['I-R1','I-C1']);
 assert.equal(c.key('Delete'),false);
 assert.equal(c.key('Backspace'),false);
 assert.equal(c.key('r'),false);
 assert.equal(log.length,0);
 assert.equal(c.key('Escape'),true);
 assert.deepEqual(log,[{kind:'select',target:null}]);
 assert.deepEqual(c.getState().selectedGroup,[]);
 assert.equal(c.getState().selected,null);
 c.syncSymbolSelection('I-R1');
 assert.equal(c.down(loc([10000,10000])),true);
 assert.equal(c.getState().drag.kind,'symbol');
 assert.equal(c.key('Delete'),false);
 assert.equal(c.key('r'),false);
 assert.equal(c.key('Escape'),true);
 assert.equal(c.getState().drag,null);
 assert.equal(c.getState().selected.instance_id,'I-R1');
 assert.equal(c.key('Delete'),true);
 assert.deepEqual(log.at(-1),{kind:'deleteSymbol',component_id:'R1',instance_id:'I-R1',base_revision:42});
 assert.equal(c.getState().selected,null);
});
test('symbol drag preview follows snapped delta and fails closed after a revision change',()=>{
 log=[];
 const c=make('select',i=>log.push(i),pairScene,pairSnap);
 assert.equal(c.down(loc([10000,10000])),true);
 assert.equal(c.getState().drag.kind,'symbol');
 assert.equal(c.symbolDragPreview(),null);
 c.move(loc([13000,14000]));
 assert.deepEqual(c.symbolDragPreview(),{instance_id:'I-R1',component_id:'R1',delta_um:[3000,4000]});
 c.move(loc([10000,10000]));
 assert.equal(c.symbolDragPreview(),null);
 c.move(loc([13000,14000]));
 c.setContext({wireSnapshot:{...pairSnap,revision:43}});
 assert.equal(c.symbolDragPreview(),null);
 assert.equal(c.up(loc([13000,14000])),true);
 assert.equal(log.some(i=>i.kind==='moveInstance'),false);
 assert.equal(c.getState().drag,null);
});
