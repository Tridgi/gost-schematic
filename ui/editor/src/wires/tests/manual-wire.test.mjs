import test from 'node:test';
import assert from 'node:assert/strict';
import { ManualWireEngine, WireError, constructWire, routeManhattan, transform, validateDocument } from '../dist/manual-wire.js';
const p=(component_id,physical_pin_number)=>({component_id,physical_pin_number});
const pin=(c,n)=>({kind:'pin',...p(c,n)});
const free=(w,side)=>({kind:'free',free_id:`${w}:${side}`});
const comp=(id,origin,side='right')=>({id,origin_um:origin,rotation:0,mirror_x:false,pins:[{...p(id,'1'),local_at_um:[0,0],outward:side}]});
const toy=()=>({schema_version:2,project_id:'toy',revision:0,source_topology_hash:'sha-frozen',
  components:[comp('R1',[0,0]),comp('C1',[14000,8000],'left'),comp('D1',[0,14000]),comp('D2',[14000,22000],'left')],
  nets:[{id:'N1',literal_source_name:'SIGNAL',members:[p('R1','1'),p('C1','1')]},
        {id:'N2',literal_source_name:'POWER',members:[p('D1','1'),p('D2','1')]}],
  wires:[],junctions:[],splices:[]});
const make=(d=toy())=>{
 // Every declared source Net must have at least one real PinRef even in negative free-wire fixtures.
 d.nets.forEach((n,i)=>{if(n.members.length===0){const id=`SEED_${i}`;d.components.push(comp(id,[800000+i*20000,800000]));n.members=[p(id,'1')];}});
 return new ManualWireEngine(d);
};
const w1=()=>constructWire('W1','N1','default',[[0,0],[4000,0],[4000,8000],[14000,8000]],pin('R1','1'),pin('C1','1'));
const w2=()=>constructWire('W2','N2','default',[[0,14000],[2000,14000],[2000,22000],[14000,22000]],pin('D1','1'),pin('D2','1'));
const commit=(e,w)=>e.commitWire(e.newTransaction(`add:${w.id}`),w);
const err=(fn,code)=>assert.throws(fn,(e)=>e instanceof WireError&&e.code===code,`expected ${code}`);
const tx=(e,kind)=>e.newTransaction(kind);
const modelHashInput=e=>JSON.stringify((({revision,...rest})=>rest)(e.snapshot));

test('physical pin→pin with 3-segment Manhattan route yields verified Net',()=>{
 const e=make();commit(e,w1()); assert.equal(e.validateNet('N1').status,'verified');assert.deepEqual(e.highlightNet('N1').wire_ids,['W1']);
});
test('other declared Net remains unrouted',()=>{const e=make();commit(e,w1());assert.equal(e.validateNet('N2').status,'unrouted');});
test('interior vertical segment moves perpendicular +3000µm',()=>{
 const e=make();commit(e,w1());e.moveSegment(tx(e,'slide'),'W1',1,3000);
 assert.deepEqual(e.snapshot.wires[0].vertices.map(v=>v.at_um),[[0,0],[7000,0],[7000,8000],[14000,8000]]);
});
test('undo+redo roundtrip exact serialized engineering snapshot',()=>{
 const e=make();commit(e,w1());const before=modelHashInput(e),rev=e.snapshot.revision;
 e.moveSegment(tx(e,'slide'),'W1',1,3000);const after=modelHashInput(e);
 assert.equal(e.undo(),true);assert.equal(modelHashInput(e),before);assert.ok(e.snapshot.revision>rev);
 assert.equal(e.redo(),true);assert.equal(modelHashInput(e),after);
});
test('X crossing different Nets is not electrical and requires no dot',()=>{
 const e=make();commit(e,w1());commit(e,w2());assert.equal(e.snapshot.junctions.length,0);
 assert.equal(e.validateNet('N1').status,'verified');assert.equal(e.validateNet('N2').status,'verified');
});
test('X crossing on same Net still disconnected without a junction',()=>{
 const d=toy();d.nets[0].members=[];
 d.components=[];d.nets=d.nets.slice(0,1);d.wires=[
  constructWire('A','N1','default',[[0,0],[10000,0]],free('A','start'),free('A','end')),
  constructWire('B','N1','default',[[5000,-5000],[5000,5000]],free('B','start'),free('B','end'))
 ];const e=make(d);assert.equal(e.snapshot.junctions.length,0);assert.equal(e.snapshot.wires.length,2);
});
test('explicit X same-Net junction splits two backbones into 4 connected branches',()=>{
 const d=toy();d.components=[];d.nets=[{id:'N1',literal_source_name:'TEST',members:[]}];d.wires=[
  constructWire('A','N1','default',[[0,0],[10000,0]],free('A','start'),free('A','end')),
  constructWire('B','N1','default',[[5000,-5000],[5000,5000]],free('B','start'),free('B','end'))];
 const e=make(d);e.toggleJunction(tx(e,'dot'),{id:'J1',net_id:'N1',layer_id:'default',at_um:[5000,0]},['A','B']);
 assert.equal(e.snapshot.wires.length,4);assert.equal(e.snapshot.junctions.length,1);
 assert.equal(e.snapshot.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)]).filter(v=>v.anchor.kind==='junction').length,4);
});
test('T branch attaches at explicit junction, underlying conductor is split',()=>{
 const d=toy();d.components=[];d.nets=[{id:'N1',literal_source_name:'TEST',members:[]}];d.wires=[
  constructWire('A','N1','default',[[0,0],[10000,0]],free('A','start'),free('A','end')),
  constructWire('B','N1','default',[[5000,0],[5000,-5000]],free('B','start'),free('B','end'))];
 const e=make(d);e.toggleJunction(tx(e,'T'),{id:'J1',net_id:'N1',layer_id:'default',at_um:[5000,0]},['A','B']);
 assert.equal(e.snapshot.wires.length,3);assert.equal(e.snapshot.junctions.length,1);
});
test('explicit foreign-Net junction rejects with atomic rollback',()=>{
 const e=make();commit(e,w1());commit(e,w2());const before=e.serialize();
 err(()=>e.toggleJunction(tx(e,'bad'),{id:'J',net_id:'N1',layer_id:'default',at_um:[4000,4000]},['W1','W2']),'NET_CONFLICT');
 assert.equal(e.serialize(),before);
});
test('junction on foreign-Net ink fails even if only own wires selected',()=>{
 const d=toy();d.components=[];d.nets=[{id:'A',literal_source_name:'A',members:[]},{id:'B',literal_source_name:'B',members:[]}];
 d.wires=[constructWire('W1','A','default',[[0,0],[10000,0]],free('W1','start'),free('W1','end')),
          constructWire('W2','A','default',[[5000,0],[5000,5000]],free('W2','start'),free('W2','end')),
          constructWire('W3','B','default',[[5000,-2000],[5000,2000]],free('W3','start'),free('W3','end'))];
 const e=make(d),before=e.serialize();
 err(()=>e.toggleJunction(tx(e,'cross'),{id:'J1',net_id:'A',layer_id:'default',at_um:[5000,0]},['W1','W2']),'NET_CONFLICT');
 assert.equal(e.serialize(),before);
});
test('splice preserves graph continuity with invisible degree-2 node',()=>{
 const e=make();commit(e,w1());e.splitWire(tx(e,'splice'),'W1',[4000,4000],'S1');
 assert.equal(e.snapshot.splices.length,1);assert.equal(e.snapshot.wires.length,2);
 assert.equal(e.snapshot.junctions.length,0);assert.equal(e.validateNet('N1').status,'verified');
});
test('splice can split segment at 1µm precise point',()=>{
 const e=make();commit(e,w1());e.splitWire(tx(e,'one-um'),'W1',[4000,1],'S1');
 assert.deepEqual(e.snapshot.splices[0].at_um,[4000,1]);
});
test('split point must be on wire interior; old state remains intact',()=>{
 const e=make();commit(e,w1());const before=e.serialize();
 err(()=>e.splitWire(tx(e,'bad'),'W1',[4001,1],'S1'),'SPLIT_POINT');assert.equal(e.serialize(),before);
});
test('delete split half leaves nonaliasing free endpoint and cleans orphan splice',()=>{
 const e=make();commit(e,w1());e.splitWire(tx(e,'split'),'W1',[4000,4000],'S1');
 const second=e.snapshot.wires.find(w=>w.id!=='W1');e.deleteWire(tx(e,'delete'),second.id);
 assert.equal(e.snapshot.splices.length,0);assert.equal(e.snapshot.wires[0].vertices.at(-1).anchor.kind,'free');
 assert.equal(e.validateNet('N1').status,'partial');
});
test('remove junction makes coincident ends electrically separate free endpoints',()=>{
 const d=toy();d.components=[];d.nets=[{id:'N1',literal_source_name:'TEST',members:[]}];d.wires=[
  constructWire('A','N1','default',[[0,0],[10000,0]],free('A','start'),free('A','end')),
  constructWire('B','N1','default',[[5000,0],[5000,-5000]],free('B','start'),free('B','end'))];
 const e=make(d);e.toggleJunction(tx(e,'add'),{id:'J1',net_id:'N1',layer_id:'default',at_um:[5000,0]},['A','B']);
 e.removeJunction(tx(e,'remove'),'J1');assert.equal(e.snapshot.junctions.length,0);
 assert.equal(new Set(e.snapshot.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)]).filter(v=>v.anchor.kind==='free').map(v=>v.anchor.free_id)).size,6);
});
test('pin world transform R90 clockwise Y-down, source physical identity retained',()=>{
 const c=comp('X',[10000,20000]); c.pins[0].local_at_um=[123,456];c.rotation=90;
 assert.deepEqual(transform(c.pins[0].local_at_um,c),[9544,20123]);
});
test('attached rotate fails with REROUTE_REQUIRED unless explicit consent, no mutation',()=>{
 const e=make();commit(e,w1());const before=e.serialize();
 err(()=>e.rotateAndReanchor(tx(e,'rotate'),'R1',90),'REROUTE_REQUIRED');assert.equal(e.serialize(),before);
});
test('rotate with consent moves pin anchor, marks route for review, retains PinRef',()=>{
 const d=toy();d.components[0].pins[0].local_at_um=[1000,0];d.components[0].origin_um=[-1000,0];
 const e=make(d);commit(e,w1());e.rotateAndReanchor(tx(e,'rotate'),'R1',90,true);
 assert.equal(e.snapshot.wires[0].vertices[0].anchor.component_id,'R1');
 assert.equal(e.snapshot.wires[0].vertices[0].anchor.physical_pin_number,'1');
 assert.equal(e.snapshot.wires[0].needs_routing_review,true);
});
test('1µm physical pin mismatch never snaps electrically',()=>{
 const e=make();const w=w1();w.vertices[0].at_um=[1,0];const before=e.serialize();
 err(()=>commit(e,w),'PIN_ANCHOR_MISMATCH');assert.equal(e.serialize(),before);
});
test('wrong Net binding fails closed',()=>{
 const e=make();const w=w1();w.net_id='N2';const before=e.serialize();
 err(()=>commit(e,w),'NET_CONFLICT');assert.equal(e.serialize(),before);
});
test('pin normal constraint must be outward',()=>{
 const e=make();const w=w1();w.vertices[1].at_um=[-4000,0];w.vertices[2].at_um=[-4000,8000];
 err(()=>commit(e,w),'PIN_NORMAL');
});
test('stale revision CAS rejects atomic wire commit',()=>{
 const e=make();const stale=tx(e,'stale');commit(e,w1());const before=e.serialize();
 err(()=>e.commitWire(stale,w2()),'STALE_REVISION');assert.equal(e.serialize(),before);
});
test('source hash mismatch fails closed',()=>{
 const e=make();const t=tx(e,'stale');t.source_topology_hash='other';
 err(()=>e.commitWire(t,w1()),'SOURCE_MISMATCH');
});
test('invalid schema version rejected on parse',()=>{
 const d=toy();d.schema_version=3;err(()=>ManualWireEngine.parse(JSON.stringify(d)),'SCHEMA_VERSION');
});
test('JSON roundtrip retains exact 1µm and physical identity',()=>{
 const e=make();commit(e,w1());e.moveSegment(tx(e,'offset'),'W1',1,1);
 const saved=e.serialize(),restored=ManualWireEngine.parse(saved);assert.equal(restored.serialize(),saved);
});
test('gridless pin start resolves exact PinRef not pointer pixels',()=>{
 const e=make();assert.deepEqual(e.beginWire(p('R1','1')),{at_um:[0,0],normal:[1,0],net_id:'N1'});
});
test('source Net identities and literal names do not change on geometry edits',()=>{
 const e=make();const original=e.snapshot.nets;commit(e,w1());e.moveSegment(tx(e,'edit'),'W1',1,3000);
 assert.deepEqual(e.snapshot.nets,original);
});
test('malformed decimal micrometres rejected',()=>{
 const d=toy();d.components[0].origin_um=[0.1,0];err(()=>validateDocument(d),'COORDINATE_RANGE');
});
test('coordinate bounds and unsafe integers fail closed',()=>{
 const d=toy();d.components[0].origin_um=[Number.MAX_SAFE_INTEGER+1,0];err(()=>validateDocument(d),'COORDINATE_RANGE');
});
test('free endpoints with matching coordinates never form electrical junction',()=>{
 const d=toy();d.components=[];d.nets=[{id:'N1',literal_source_name:'N1',members:[]}];d.wires=[
 constructWire('A','N1','default',[[0,0],[1000,0]],free('A','start'),free('A','end')),
 constructWire('B','N1','default',[[1000,0],[1000,1000]],free('B','start'),free('B','end'))];
 const e=make(d);assert.equal(e.snapshot.junctions.length,0);assert.notEqual(e.snapshot.wires[0].vertices.at(-1).anchor.free_id,e.snapshot.wires[1].vertices[0].anchor.free_id);
});
test('bare auto-routing proposal does not mutate any electrical state',()=>{
 const e=make(),before=e.serialize();const route=routeManhattan([0,0],[14000,8000],[1,0],[-1,0]);
 assert.ok(route.length>=4);assert.equal(e.serialize(),before);
});

test('Undo cannot recreate a stale CAS generation (ABA protection)',()=>{
 const e=make();commit(e,w1());const old=tx(e,'old-client');
 assert.equal(e.undo(),true);assert.ok(e.snapshot.revision>old.base_revision);
 const before=e.serialize();err(()=>e.commitWire(old,w2()),'STALE_REVISION');assert.equal(e.serialize(),before);
});
test('redo increments generation without sacrificing engineering geometry hash',()=>{
 const e=make();commit(e,w1());const original=modelHashInput(e),rev=e.snapshot.revision;
 e.undo();e.redo();assert.equal(modelHashInput(e),original);assert.equal(e.snapshot.revision,rev+2);
});
test('hidden splice can merge again preserving Net and contact identities',()=>{
 const e=make();commit(e,w1());e.splitWire(tx(e,'split'),'W1',[4000,4000],'S1');
 e.mergeSplice(tx(e,'merge'),'S1');assert.equal(e.snapshot.wires.length,1);
 assert.equal(e.snapshot.splices.length,0);assert.deepEqual(e.snapshot.wires[0].vertices[0].anchor,pin('R1','1'));
 assert.deepEqual(e.snapshot.wires[0].vertices.at(-1).anchor,pin('C1','1'));
 assert.equal(e.validateNet('N1').status,'verified');
});
test('vertex drag inserts orthogonal elbows without changing pin identity',()=>{
 const e=make();commit(e,w1());e.moveVertex(tx(e,'vertex'),'W1',1,[6000,2000]);
 const pts=e.snapshot.wires[0].vertices.map(v=>v.at_um);
 for(let i=1;i<pts.length;i++)assert.ok(pts[i][0]===pts[i-1][0]||pts[i][1]===pts[i-1][1]);
 assert.deepEqual(e.snapshot.wires[0].vertices[0].anchor,pin('R1','1'));
 assert.equal(e.snapshot.wires[0].needs_routing_review,true);
});
test('vertex drag must not edit anchored terminal',()=>{
 const e=make();commit(e,w1());const before=e.serialize();
 err(()=>e.moveVertex(tx(e,'bad'),'W1',0,[1000,1000]),'PIN_ANCHOR_PROTECTED');assert.equal(e.serialize(),before);
});

test('source Net with single declared pin and unrelated free ink is not VERIFIED',()=>{
 const d=toy();d.components=d.components.slice(0,1);d.nets=[{id:'N1',literal_source_name:'SINGLE',members:[p('R1','1')]}];
 d.wires=[constructWire('F1','N1','default',[[5000,10000],[7000,10000]],free('F1','start'),free('F1','end'))];
 const e=make(d);assert.equal(e.validateNet('N1').status,'partial');
});
test('explicit visible junction cannot overlap foreign declared physical pin even without foreign wire',()=>{
 const d=toy();d.components=[comp('P1',[5000,0])];
 d.nets=[{id:'A',literal_source_name:'A',members:[]},{id:'B',literal_source_name:'B',members:[p('P1','1')]}];
 d.wires=[constructWire('W1','A','default',[[0,0],[10000,0]],free('W1','start'),free('W1','end')),
          constructWire('W2','A','default',[[5000,0],[5000,5000]],free('W2','start'),free('W2','end'))];
 const e=make(d),before=e.serialize();
 err(()=>e.toggleJunction(tx(e,'invalid-dot'),{id:'J',net_id:'A',layer_id:'default',at_um:[5000,0]},['W1','W2']),'NET_CONFLICT');
 assert.equal(e.serialize(),before);
});

test('declared source Net must have physical members (no fake 0-pin electric Net)',()=>{
 const d=toy();d.nets[0].members=[];err(()=>validateDocument(d),'INVALID_NET');
});
test('connected source pins with a dangling branch cannot claim VERIFIED',()=>{
 const e=make();commit(e,w1());commit(e,constructWire('OPEN','N1','default',[[50000,50000],[51000,50000]],free('OPEN','start'),free('OPEN','end')));
 assert.equal(e.validateNet('N1').status,'partial');
});
test('reroute tagged needs_routing_review blocks VERIFIED even with all pins connected',()=>{
 const d=toy();d.components[0].pins[0].local_at_um=[1000,0];d.components[0].origin_um=[-1000,0];
 const e=make(d);commit(e,w1());e.rotateAndReanchor(tx(e,'rebuild'),'R1',90,true);
 assert.equal(e.validateNet('N1').status,'partial');
});

test('dangling endpoint diagnostic is explicit and scoped to declared Net',()=>{
 const e=make();commit(e,w1());commit(e,constructWire('OPEN','N1','default',[[50000,50000],[51000,50000]],free('OPEN','start'),free('OPEN','end')));
 assert.deepEqual(e.danglingEndpoints('N1'),['OPEN:end','OPEN:start']);
 assert.deepEqual(e.danglingEndpoints('N2'),[]);
});

test('ProjectV2 arbitrary globally unique free IDs remain stable across split/merge',()=>{
 const e=make(), start={kind:'free',free_id:'external-free-α'}, end={kind:'free',free_id:'external-free-β'};
 commit(e,constructWire('CUSTOM','N1','default',[[30000,30000],[40000,30000]],start,end));
 assert.deepEqual([e.snapshot.wires[0].vertices[0].anchor,e.snapshot.wires[0].vertices.at(-1).anchor],[start,end]);
 e.splitWire(tx(e,'split-custom'),'CUSTOM',[35000,30000],'S-custom');
 assert.deepEqual(
  e.snapshot.wires.flatMap(w=>[w.vertices[0].anchor,w.vertices.at(-1).anchor]).filter(a=>a.kind==='free').map(a=>a.free_id).sort(),
  ['external-free-α','external-free-β']);
 e.mergeSplice(tx(e,'merge-custom'),'S-custom');
 assert.deepEqual([e.snapshot.wires[0].vertices[0].anchor,e.snapshot.wires[0].vertices.at(-1).anchor],[start,end]);
});

test('ProjectV2 duplicate free IDs across wire endpoints fail atomically',()=>{
 const e=make(), anchor={kind:'free',free_id:'external-UUID'};
 commit(e,constructWire('A','N1','default',[[25000,40000],[30000,40000]],anchor,{kind:'free',free_id:'other-UUID'}));
 const before=e.serialize();
 err(()=>commit(e,constructWire('B','N1','default',[[50000,40000],[60000,40000]],anchor,{kind:'free',free_id:'third-UUID'})),'FREE_ALIAS');
 assert.equal(e.serialize(),before);
});

test('ProjectV2 empty arbitrary free ID fails closed without history mutation',()=>{
 const e=make(),before=e.serialize();
 err(()=>commit(e,constructWire('E','N1','default',[[35000,40000],[36000,40000]],{kind:'free',free_id:''},{kind:'free',free_id:'ok'})),'INVALID_ID');
 assert.equal(e.serialize(),before);
});

test('SVG canvas segment_id moves exactly the selected interior vertical segment by 3000µm',()=>{
 const e=make();commit(e,w1());
 const wire=e.snapshot.wires.find(w=>w.id==='W1');
 assert.equal(wire.segments[1].id,'W1:s1');
 e.moveSegmentById(tx(e,'canvas-handle'),'W1',wire.segments[1].id,3000);
 assert.deepEqual(e.snapshot.wires.find(w=>w.id==='W1').vertices.map(v=>v.at_um),
                  [[0,0],[7000,0],[7000,8000],[14000,8000]]);
});

test('SVG canvas stale or unknown segment_id refuses movement and preserves history',()=>{
 const e=make();commit(e,w1());const prior=e.serialize(),txn=tx(e,'wrong-handle');
 err(()=>e.moveSegmentById(txn,'W1','unrelated:s1',3000),'UNKNOWN_SEGMENT');
 assert.equal(e.serialize(),prior);
 e.moveSegmentById(txn,'W1','W1:s1',3000);
 err(()=>e.moveSegmentById(txn,'W1','W1:s1',3000),'STALE_REVISION');
});

test('CAS-guarded component placement changes only disconnected physical component coordinates and survives undo/redo',()=>{
 const e=make(),source=JSON.stringify(e.snapshot.nets),before=e.snapshot.components[0].origin_um;
 const stale=tx(e,'stale-placement');
 e.moveComponent(tx(e,'place-R1'),'R1',[6000,9000]);
 assert.deepEqual(e.snapshot.components[0].origin_um,[6000,9000]);
 assert.equal(JSON.stringify(e.snapshot.nets),source);
 const prior=e.serialize();
 err(()=>e.moveComponent(stale,'R1',[7000,9000]),'STALE_REVISION');
 assert.equal(e.serialize(),prior);
 assert.equal(e.undo(),true);
 assert.deepEqual(e.snapshot.components[0].origin_um,before);
 assert.equal(e.redo(),true);
 assert.deepEqual(e.snapshot.components[0].origin_um,[6000,9000]);
});
test('moving connected physical component refuses to drift authored conductors',()=>{
 const e=make();commit(e,w1());const prior=e.serialize();
 err(()=>e.moveComponent(tx(e,'bad-connected-move'),'R1',[5000,0]),'REROUTE_REQUIRED');
 assert.equal(e.serialize(),prior);
 assert.equal(e.snapshot.wires[0].vertices[0].anchor.component_id,'R1');
});
test('out of range, fractional, empty ID and unknown component placements fail atomically',()=>{
 const e=make(),before=e.serialize();
 for(const p of [[1.5,0],[1000000001,0],[Infinity,0]]){
  err(()=>e.moveComponent(tx(e,'bad-coordinate'),'R1',p),'COORDINATE_RANGE');
  assert.equal(e.serialize(),before);
 }
 err(()=>e.moveComponent(tx(e,'empty'),'',[5000,1000]),'INVALID_ID');
 err(()=>e.moveComponent(tx(e,'unknown'),'???',[5000,1000]),'UNKNOWN_COMPONENT');
 assert.equal(e.serialize(),before);
});

test('explicit same-Net X connects only by stable segment handles under CAS, dot has four branches',()=>{
 const d=toy();
 d.wires=[
  constructWire('X-H','N1','default',[[2000,0],[16000,0]],free('X-H','start'),free('X-H','end')),
  constructWire('X-V','N1','default',[[8000,-6000],[8000,6000]],free('X-V','start'),free('X-V','end'))
 ];
 const e=make(d),before=JSON.stringify(e.snapshot.nets);
 assert.equal(e.snapshot.junctions.length,0);
 const selected=d.wires.map(w=>({wire_id:w.id,segment_id:w.segments[0].id}));
 e.connectCrossingSegmentsById(e.newTransaction('explicit-x'),selected,'J-X');
 assert.deepEqual(e.snapshot.junctions.map(j=>j.at_um),[[8000,0]]);
 assert.equal(e.snapshot.wires.length,4);
 assert.equal(e.snapshot.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)])
   .filter(v=>v.anchor.kind==='junction'&&v.anchor.junction_id==='J-X').length,4);
 assert.equal(JSON.stringify(e.snapshot.nets),before);
 assert.equal(e.undo(),true);
 assert.equal(e.snapshot.junctions.length,0);
 assert.equal(e.snapshot.wires.length,2);
 assert.equal(e.redo(),true);
 assert.equal(e.snapshot.junctions.length,1);
});
test('explicit T with free branch attaches to middle of same-Net backbone',()=>{
 const d=toy();
 d.wires=[
  constructWire('T-H','N1','default',[[2000,0],[16000,0]],free('T-H','start'),free('T-H','end')),
  constructWire('T-V','N1','default',[[8000,0],[8000,-6000]],free('T-V','start'),free('T-V','end'))
 ];
 const e=make(d);
 e.connectCrossingSegmentsById(e.newTransaction('explicit-t'),
   d.wires.map(w=>({wire_id:w.id,segment_id:w.segments[0].id})),'J-T');
 assert.equal(e.snapshot.junctions.length,1);
 assert.deepEqual(e.snapshot.junctions[0].at_um,[8000,0]);
 assert.equal(e.snapshot.wires.length,3);
});
test('explicit foreign-Net cross refuses dot and preserves all conductors',()=>{
 const d=toy();
 d.wires=[
  constructWire('NA','N1','default',[[2000,0],[16000,0]],free('NA','start'),free('NA','end')),
  constructWire('NB','N2','default',[[8000,-6000],[8000,6000]],free('NB','start'),free('NB','end'))
 ];
 const e=make(d),before=e.serialize(),pick=d.wires.map(w=>({wire_id:w.id,segment_id:w.segments[0].id}));
 err(()=>e.connectCrossingSegmentsById(e.newTransaction('cross-net'),pick,'J-X'),'NET_CONFLICT');
 assert.equal(e.serialize(),before);
});
test('stale, forged ID, parallel overlap and disjoint crossing reject without mutation',()=>{
 const d=toy();
 d.wires=[
  constructWire('H','N1','default',[[2000,0],[16000,0]],free('H','start'),free('H','end')),
  constructWire('V','N1','default',[[8000,-6000],[8000,6000]],free('V','start'),free('V','end'))
 ];
 const e=make(d),pick=d.wires.map(w=>({wire_id:w.id,segment_id:w.segments[0].id}));
 const old=e.newTransaction('old');
 e.moveComponent(e.newTransaction('move-unconnected'),'D1',[1000,14000]);
 const before=e.serialize();
 err(()=>e.connectCrossingSegmentsById(old,pick,'J-X'),'STALE_REVISION');
 err(()=>e.connectCrossingSegmentsById(e.newTransaction('forged'),
   [{...pick[0],segment_id:'unknown'},pick[1]],'J-X'),'UNKNOWN_SEGMENT');
 assert.equal(e.serialize(),before);
 const other=toy();
 other.wires=[
  constructWire('H1','N1','default',[[0,1000],[10000,1000]],free('H1','start'),free('H1','end')),
  constructWire('H2','N1','default',[[3000,1000],[14000,1000]],free('H2','start'),free('H2','end'))
 ];
 const parallel=make(other),past=parallel.serialize();
 err(()=>parallel.connectCrossingSegmentsById(parallel.newTransaction('overlap'),
   other.wires.map(w=>({wire_id:w.id,segment_id:w.segments[0].id})),'J'),
   'AMBIGUOUS_JUNCTION');
 assert.equal(parallel.serialize(),past);
});


test('R4 connected move requires consent and rebuilds one wire with physical PinRef, stable Net and review flag',()=>{
 const e=make();commit(e,w1());
 const original=e.snapshot;const txBefore=e.newTransaction('stale-before-move');
 err(()=>e.moveComponentAndReanchor(e.newTransaction('reject'),'R1',[0,3000],false),'REROUTE_REQUIRED');
 assert.deepEqual(e.snapshot,original);
 e.moveComponentAndReanchor(e.newTransaction('consent'),'R1',[0,3000],true);
 assert.deepEqual(e.snapshot.components.find(x=>x.id==='R1').origin_um,[0,3000]);
 assert.equal(e.snapshot.wires.length,1);
 const w=e.snapshot.wires[0];
 assert.equal(w.id,'W1');assert.equal(w.net_id,'N1');assert.equal(w.needs_routing_review,true);
 assert.deepEqual(w.vertices[0].anchor,pin('R1','1'));
 assert.deepEqual(w.vertices.at(-1).anchor,pin('C1','1'));
 assert.deepEqual(w.vertices[0].at_um,[0,3000]);
 assert.equal(JSON.stringify(e.snapshot.nets),JSON.stringify(original.nets));
 assert.equal(e.snapshot.junctions.length,0);
 assert.equal(e.validateNet('N1').status,'partial');
 err(()=>e.moveComponentAndReanchor(txBefore,'R1',[1000,3000],true),'STALE_REVISION');
 assert.equal(e.undo(),true);assert.equal(JSON.stringify(e.snapshot.nets),JSON.stringify(original.nets));
 assert.deepEqual(e.snapshot.wires,original.wires);
 assert.equal(e.redo(),true);assert.deepEqual(e.snapshot.wires[0],w);
});
test('R4 connected component with multiple same- and different-Net wires reanchors every signed endpoint atomically',()=>{
 const d=toy();
 // The R1 pin is a member of exactly one Net, but multiple authored wires
 // can branch from it. Another declared Net is independent.
 d.wires=[
  w1(),
  constructWire('R1-branch','N1','default',[[0,0],[2000,0],[2000,10000]],
    pin('R1','1'),free('R1-branch','end')),
  w2()
 ];
 const e=make(d),source=e.snapshot,prev=JSON.stringify(e.snapshot.nets);
 e.moveComponentAndReanchor(e.newTransaction('move-multi'),'R1',[0,3000],true);
 const after=e.snapshot;
 assert.equal(after.wires.length,3);
 assert.equal(after.wires.find(w=>w.id==='W2').needs_routing_review,undefined);
 assert.deepEqual(after.wires.find(w=>w.id==='W2'),source.wires.find(w=>w.id==='W2'));
 for(const name of ['W1','R1-branch']){
  const w=after.wires.find(x=>x.id===name);
  assert.equal(w.net_id,'N1');
  assert.equal(w.needs_routing_review,true);
  assert.deepEqual(w.vertices[0].at_um,[0,3000]);
  assert.deepEqual(w.vertices[0].anchor,pin('R1','1'));
 }
 assert.equal(JSON.stringify(after.nets),prev);
 assert.equal(after.junctions.length,0);
 assert.equal(e.validateNet('N2').status,'verified');
 assert.equal(e.undo(),true);assert.deepEqual(e.snapshot.wires,source.wires);
});
test('R4 connected move impossible geometry must roll back component, wire and Net CAS together',()=>{
 const e=make();commit(e,w1());const original=e.serialize();
 err(()=>e.moveComponentAndReanchor(e.newTransaction('degenerate'),'R1',[14000,8000],true),'WIRE_GEOMETRY');
 assert.equal(e.serialize(),original);
});
test('R4 explicit rotation of attached component regenerates physical endpoints but never auto-approves route',()=>{
 const e=make();commit(e,w1());const source=e.snapshot;
 err(()=>e.rotateAndReanchor(e.newTransaction('reject-rotate'),'R1',90,false),'REROUTE_REQUIRED');
 assert.deepEqual(e.snapshot,source);
 e.rotateAndReanchor(e.newTransaction('confirm-rotate'),'R1',90,true);
 assert.equal(e.snapshot.components.find(x=>x.id==='R1').rotation,90);
 assert.equal(e.snapshot.wires[0].needs_routing_review,true);
 assert.deepEqual(e.snapshot.wires[0].vertices[0].anchor,pin('R1','1'));
 assert.equal(JSON.stringify(e.snapshot.nets),JSON.stringify(source.nets));
 assert.equal(e.snapshot.junctions.length,0);
 assert.equal(e.undo(),true);
 assert.deepEqual(e.snapshot.wires,source.wires);
 assert.equal(e.redo(),true);
 assert.equal(e.snapshot.components.find(x=>x.id==='R1').rotation,90);
});

test('R14 group movement preserves internal segment IDs and external PinRefs in one revision',()=>{
 const e=make();commit(e,w1());commit(e,w2());
 const before=e.snapshot,model=modelHashInput(e),stale=tx(e,'stale');
 err(()=>e.moveComponentsAndReanchor(tx(e,'reject'),['R1','C1','D1'],[2000,3000]),'GROUP_REROUTE_REQUIRED');
 assert.deepEqual(e.snapshot,before);
 e.moveComponentsAndReanchor(tx(e,'group'),['R1','C1','D1'],[2000,3000],true);
 const after=e.snapshot;
 assert.equal(after.revision,before.revision+1);
 assert.deepEqual(after.nets,before.nets);
 assert.deepEqual(after.components.find(c=>c.id==='D2'),before.components.find(c=>c.id==='D2'));
 assert.deepEqual(after.wires[0].segments,before.wires[0].segments);
 assert.deepEqual(after.wires[0].vertices,before.wires[0].vertices.map(v=>({...v,at_um:[v.at_um[0]+2000,v.at_um[1]+3000]})));
 assert.deepEqual(after.wires[1].vertices.at(-1),before.wires[1].vertices.at(-1));
 assert.equal(after.wires[1].vertices[0].anchor.component_id,'D1');
 assert.ok(after.wires.every(w=>w.needs_routing_review));
 assert.equal(e.validateNet('N1').status,'partial');
 assert.equal(e.validateNet('N2').status,'partial');
 err(()=>e.moveComponentsAndReanchor(stale,['R1','C1'],[1000,1000],true),'STALE_REVISION');
 assert.deepEqual(e.snapshot,after);
 assert.equal(e.undo(),true);assert.equal(modelHashInput(e),model);
 assert.equal(e.redo(),true);assert.deepEqual(e.snapshot.wires,after.wires);
});
test('R14 unsatisfiable external group route rolls back every component and wire',()=>{
 const e=make();commit(e,w1());commit(e,w2());
 const before=e.serialize();
 err(()=>e.moveComponentsAndReanchor(tx(e,'coincident'),['R1','D1'],[14000,8000],true),'WIRE_GEOMETRY');
 assert.equal(e.serialize(),before);
 err(()=>e.moveComponentsAndReanchor(tx(e,'duplicate'),['R1','R1'],[1000,1000],true),'INVALID_GROUP');
 assert.equal(e.serialize(),before);
});
test('R14 stationary splice remains electrically explicit after both adjacent components move',()=>{
 const e=make();commit(e,w1());e.splitWire(tx(e,'split'),'W1',[4000,4000],'S1');
 const before=e.snapshot;
 e.moveComponentsAndReanchor(tx(e,'group-splice'),['R1','C1'],[1000,1000],true);
 const after=e.snapshot;
 assert.deepEqual(after.splices,before.splices);
 assert.deepEqual(after.nets,before.nets);
 assert.deepEqual(after.wires.map(w=>w.id),before.wires.map(w=>w.id));
 assert.ok(after.wires.every(w=>w.needs_routing_review));
 assert.equal(e.validateNet('N1').status,'partial');
 assert.equal(e.validateNet('N1').pin_groups.length,1);
});

test('R19 minimizes bends, balances Z routes and respects outward normals',()=>{
 assert.deepEqual(routeManhattan([0,0],[14000,0],[1,0],[-1,0]),[[0,0],[14000,0]]);
 assert.deepEqual(routeManhattan([0,0],[14000,8000],[1,0],[0,-1]),[[0,0],[14000,0],[14000,8000]]);
 assert.deepEqual(routeManhattan([0,0],[14000,8000],[1,0],[-1,0]),[[0,0],[7000,0],[7000,8000],[14000,8000]]);
 assert.deepEqual(routeManhattan([0,0],[8000,14000],[0,1],[0,-1]),[[0,0],[0,7000],[8000,7000],[8000,14000]]);
 const path=routeManhattan([0,0],[14000,0],[-1,0],[1,0]);
 assert.ok(path.length>=4);assert.ok(path[1][0]<0);assert.ok(path.at(-2)[0]>14000);
 assert.deepEqual(path,routeManhattan([0,0],[14000,0],[-1,0],[1,0]));
 err(()=>routeManhattan([0,0],[14000,0],[1,0],[-1,0],2000,{accept:()=>false}),'REROUTE_REQUIRED');
});

test('delete interior segment splits wire into two reviewed parts and leaves foreign Net intact',()=>{
 const e=make();commit(e,w1());commit(e,w2());const rev=e.snapshot.revision;
 const w2Before=structuredClone(e.snapshot.wires.find(w=>w.id==='W2'));
 const netsBefore=structuredClone(e.snapshot.nets);
 e.deleteSegment(tx(e,'del-mid'),'W1','W1:s1');
 const s=e.snapshot;assert.equal(s.revision,rev+1);
 assert.deepEqual(s.wires.map(w=>w.id),['W1','W1:part1','W2']);
 const [a,b,w2After]=s.wires;
 assert.deepEqual(a.vertices.map(v=>v.at_um),[[0,0],[4000,0]]);
 assert.deepEqual(b.vertices.map(v=>v.at_um),[[4000,8000],[14000,8000]]);
 assert.deepEqual(a.vertices[0].anchor,pin('R1','1'));
 assert.deepEqual(a.vertices.at(-1).anchor,{kind:'free',free_id:'W1:split'});
 assert.deepEqual(b.vertices[0].anchor,{kind:'free',free_id:'W1:part1:split'});
 assert.deepEqual(b.vertices.at(-1).anchor,pin('C1','1'));
 assert.deepEqual(a.segments.map(x=>x.id),['W1:s0']);
 assert.deepEqual(b.segments.map(x=>x.id),['W1:part1:s0']);
 assert.equal(a.needs_routing_review,true);assert.equal(b.needs_routing_review,true);
 assert.equal(a.net_id,'N1');assert.equal(b.net_id,'N1');assert.equal(a.layer_id,'default');assert.equal(b.layer_id,'default');
 assert.deepEqual(w2After,w2Before);assert.deepEqual(s.nets,netsBefore);
 assert.equal(e.validateNet('N1').status,'partial');assert.equal(e.validateNet('N2').status,'verified');
 const freeIds=s.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)]).filter(v=>v.anchor.kind==='free').map(v=>v.anchor.free_id);
 assert.equal(new Set(freeIds).size,freeIds.length);
});

test('delete first segment shortens wire with fresh free start and keeps far pin',()=>{
 const e=make();commit(e,w1());e.deleteSegment(tx(e,'del-first'),'W1','W1:s0');
 const [w]=e.snapshot.wires;assert.equal(w.id,'W1');
 assert.deepEqual(w.vertices.map(v=>v.at_um),[[4000,0],[4000,8000],[14000,8000]]);
 assert.deepEqual(w.vertices[0].anchor,{kind:'free',free_id:'W1:start'});
 assert.deepEqual(w.vertices.at(-1).anchor,pin('C1','1'));
 assert.deepEqual(w.segments.map(s=>s.id),['W1:s0','W1:s1']);
 assert.equal(w.needs_routing_review,true);assert.equal(e.validateNet('N1').status,'partial');
});

test('delete last segment shortens wire with fresh free end and keeps start pin',()=>{
 const e=make();commit(e,w1());e.deleteSegment(tx(e,'del-last'),'W1','W1:s2');
 const [w]=e.snapshot.wires;assert.equal(w.id,'W1');
 assert.deepEqual(w.vertices.map(v=>v.at_um),[[0,0],[4000,0],[4000,8000]]);
 assert.deepEqual(w.vertices[0].anchor,pin('R1','1'));
 assert.deepEqual(w.vertices.at(-1).anchor,{kind:'free',free_id:'W1:end'});
 assert.deepEqual(w.segments.map(s=>s.id),['W1:s0','W1:s1']);
 assert.equal(w.needs_routing_review,true);assert.equal(e.validateNet('N1').status,'partial');
});

test('delete first segment never reuses an existing Free ID',()=>{
 const d=toy();d.wires=[constructWire('W9','N1','default',[[0,0],[4000,0],[4000,8000]],free('W9','start'),free('W9','end'))];
 const e=make(d);e.deleteSegment(tx(e,'del-free'),'W9','W9:s0');
 const [w]=e.snapshot.wires;
 assert.deepEqual(w.vertices[0].anchor,{kind:'free',free_id:'W9:start#1'});
 assert.deepEqual(w.vertices.at(-1).anchor,{kind:'free',free_id:'W9:end'});
 const freeIds=e.snapshot.wires.flatMap(x=>[x.vertices[0],x.vertices.at(-1)]).filter(v=>v.anchor.kind==='free').map(v=>v.anchor.free_id);
 assert.equal(new Set(freeIds).size,freeIds.length);
});

test('delete only segment removes the wire and preserves other Net',()=>{
 const e=make();commit(e,w2());
 commit(e,constructWire('S1','N1','default',[[30000,30000],[40000,30000]],free('S1','start'),free('S1','end')));
 e.deleteSegment(tx(e,'del-only'),'S1','S1:s0');
 assert.deepEqual(e.snapshot.wires.map(w=>w.id),['W2']);
 assert.equal(e.validateNet('N2').status,'verified');assert.notEqual(e.validateNet('N1').status,'verified');
});

test('deleteSegment is one transactional step with exact undo/redo',()=>{
 const e=make();commit(e,w1());commit(e,w2());
 const before=modelHashInput(e),rev=e.snapshot.revision;
 e.deleteSegment(tx(e,'del-undo'),'W1','W1:s1');const after=modelHashInput(e);
 assert.equal(e.snapshot.revision,rev+1);
 assert.equal(e.undo(),true);assert.equal(modelHashInput(e),before);assert.equal(e.snapshot.wires.length,2);
 assert.equal(e.redo(),true);assert.equal(modelHashInput(e),after);
});

test('deleteSegment rejects unknown or foreign segment atomically',()=>{
 const e=make();commit(e,w1());commit(e,w2());
 const before=e.serialize(),rev=e.snapshot.revision;
 err(()=>e.deleteSegment(tx(e,'bad1'),'NOPE','W1:s0'),'UNKNOWN_WIRE');
 err(()=>e.deleteSegment(tx(e,'bad2'),'W1','W1:nope'),'UNKNOWN_SEGMENT');
 err(()=>e.deleteSegment(tx(e,'bad3'),'W1','W2:s0'),'UNKNOWN_SEGMENT');
 err(()=>e.deleteSegment(tx(e,'bad4'),'W1',''),'INVALID_ID');
 assert.equal(e.serialize(),before);assert.equal(e.snapshot.revision,rev);
});

test('deleteSegment rejects stale transaction revision without mutation',()=>{
 const e=make();commit(e,w1());const stale=tx(e,'del-stale');
 commit(e,w2());const before=e.serialize();
 err(()=>e.deleteSegment(stale,'W1','W1:s1'),'STALE_REVISION');
 assert.equal(e.serialize(),before);assert.deepEqual(e.snapshot.wires.map(w=>w.id),['W1','W2']);
});

test('deleteSegment keeps degree-two junction; removing last branch cleans orphan junction and undoes atomically',()=>{
 const d=toy();d.components=[];d.nets=[{id:'N1',literal_source_name:'TEST',members:[]}];d.wires=[
  constructWire('A','N1','default',[[0,0],[10000,0]],free('A','start'),free('A','end')),
  constructWire('B','N1','default',[[5000,0],[5000,-5000]],free('B','start'),free('B','end'))];
 const e=make(d);e.toggleJunction(tx(e,'T'),{id:'J1',net_id:'N1',layer_id:'default',at_um:[5000,0]},['A','B']);
 assert.equal(e.snapshot.wires.length,3);assert.equal(e.snapshot.junctions.length,1);
 const tState=modelHashInput(e);
 const branch=e.snapshot.wires.find(w=>w.vertices.some(v=>v.at_um[0]===5000&&v.at_um[1]===-5000));
 assert.equal(branch.segments.length,1);
 e.deleteSegment(tx(e,'del-branch'),branch.id,branch.segments[0].id);
 assert.equal(e.snapshot.junctions.length,1);assert.equal(e.snapshot.wires.length,2);
 const junctionRefs=e.snapshot.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)]).filter(v=>v.anchor.kind==='junction'&&v.anchor.junction_id==='J1');
 assert.equal(junctionRefs.length,2);
 const left=e.snapshot.wires.find(w=>w.vertices.some(v=>v.at_um[0]===0&&v.at_um[1]===0));
 assert.equal(left.segments.length,1);
 e.deleteSegment(tx(e,'del-left'),left.id,left.segments[0].id);
 assert.equal(e.snapshot.junctions.length,0);assert.equal(e.snapshot.wires.length,1);
 const remaining=e.snapshot.wires[0];
 const atJ=remaining.vertices.find(v=>v.at_um[0]===5000&&v.at_um[1]===0);
 assert.equal(atJ.anchor.kind,'free');assert.ok(atJ.anchor.free_id.startsWith(`${remaining.id}:`));
 const freeIds=e.snapshot.wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)]).filter(v=>v.anchor.kind==='free').map(v=>v.anchor.free_id);
 assert.equal(new Set(freeIds).size,freeIds.length);
 assert.equal(e.undo(),true);assert.equal(e.undo(),true);
 assert.equal(modelHashInput(e),tState);assert.equal(e.snapshot.junctions.length,1);assert.equal(e.snapshot.wires.length,3);
});
