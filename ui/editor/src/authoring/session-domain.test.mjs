/** R3 model suite tests actual bundled domain modules, not a new parallel wire graph.
 * esbuild is already a locked Vite dependency. This bundle is transient and
 * exercises the same TypeScript code executed by the browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const temp=mkdtempSync(join(tmpdir(),'gscad-r3-domain-'));
process.on('exit',()=>rmSync(temp,{force:true,recursive:true}));
const bundle=join(temp,'authoring.mjs');
await build({
 entryPoints:[fileURLToPath(new URL('./session.ts',import.meta.url))],
 outfile:bundle,bundle:true,platform:'node',format:'esm',target:'node22',
 logLevel:'silent'
});
const {AuthoringSession,newBlankProject}=await import(pathToFileURL(bundle).href);
function newSession(){return new AuthoringSession(newBlankProject());}
function placePair(session){
 session.place(session.newTransaction('place-r'),'symbol/resistor.fixed',[100000,100000]);
 session.place(session.newTransaction('place-c'),'symbol/capacitor.fixed',[155000,100000]);
 const parts=Object.fromEntries(session.file.project.components.map(c=>[c.refdes,c.id]));
 return {r:parts.R1,c:parts.C1};
}
const pin=(id,number)=>({component_id:id,physical_pin_number:number});

test('empty project A3 uses DRAFT Python-source R/C library, no fabricated TL494 SHA',()=>{
 const doc=newBlankProject(),s=new AuthoringSession(doc);
 assert.equal(doc.format,'gscad-project');
 assert.equal(doc.project.components.length,0);
 assert.equal(doc.project.nets.length,0);
 assert.equal(s.snapshot.wires.length,0);
 assert.deepEqual(doc.project.sheets[0].frame.size_um,[420000,297000]);
 assert.equal(doc.project.provenance.status,'synthetic');
 assert.equal(doc.project.provenance.source_sha,'0'.repeat(40));
 assert.deepEqual(doc.project.symbol_definitions.map(x=>x.status),['draft','draft']);
 const resistor=doc.project.symbol_definitions.find(x=>x.id==='symbol/resistor.fixed');
 const capacitor=doc.project.symbol_definitions.find(x=>x.id==='symbol/capacitor.fixed');
 assert.deepEqual(resistor.pins.map(x=>x.at_um),[[-8000,0],[8000,0]]);
 assert.deepEqual(capacitor.graphics.map(x=>x.kind),['line','line','line','line']);
});

test('stale command CAS and duplicate refdes are rejected atomically',()=>{
 const s=newSession(),old=s.newTransaction('old');
 const {r,c}=placePair(s);
 const before=JSON.stringify(s.file);
 assert.throws(()=>s.place(old,'symbol/resistor.fixed',[20_000,20_000]),/STALE_REVISION/);
 const id=s.file.project.sheets[0].instances.find(x=>x.component_id===c).id;
 assert.throws(()=>s.updateProperty(s.newTransaction('duplicate'),id,'refdes','R1'),/DUPLICATE_REFDES/);
 assert.equal(JSON.stringify(s.file),before);
 assert.equal(s.snapshot.components.length,2);
 assert.notEqual(r,c);
});

test('real physical pin-to-pin Net is created once; Undo/Redo replaces full canonical model',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const before=s.file;
 s.connect(s.newTransaction('connect'),pin(r,'2'),pin(c,'1'));
 const file=s.file;
 assert.equal(file.project.nets.length,1);
 assert.equal(file.project.sheets[0].wires.length,1);
 assert.deepEqual(file.project.nets[0].members,[pin(r,'2'),pin(c,'1')]);
 assert.equal(file.project.sheets[0].junctions.length,0);
 assert.deepEqual(file.project.sheets[0].instances,before.project.sheets[0].instances);
 assert.throws(()=>s.connect(s.newTransaction('bad'),pin(r,'2'),pin(c,'999')),/UNKNOWN_PIN/);
 assert.deepEqual(s.file,file);
 const stale=s.newTransaction('future');
 assert.equal(s.undo(),true);
 assert.deepEqual(s.file,before);
 assert.throws(()=>s.connect(stale,pin(r,'2'),pin(c,'1')),/STALE_REVISION/);
 assert.equal(s.redo(),true);
 assert.deepEqual(s.file,file);
});

test('two different user Nets never short at visual crossing or malformed physical PinRef',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.place(s.newTransaction('r2'),'symbol/resistor.fixed',[100000,150000]);
 s.place(s.newTransaction('c2'),'symbol/capacitor.fixed',[155000,150000]);
 const ids=Object.fromEntries(s.file.project.components.map(x=>[x.refdes,x.id]));
 s.connect(s.newTransaction('n1'),pin(r,'2'),pin(c,'1'));
 s.connect(s.newTransaction('n2'),pin(ids.R2,'2'),pin(ids.C2,'1'));
 const source=JSON.stringify(s.file);
 assert.throws(()=>s.connect(s.newTransaction('short'),pin(r,'2'),pin(ids.C2,'1')),/NET_CONFLICT/);
 assert.equal(JSON.stringify(s.file),source);
 assert.equal(s.file.project.nets.length,2);
 assert.equal(s.file.project.sheets[0].junctions.length,0);
});

test('deleting connected component requires route disposition; delete wire is separately Undoable',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.connect(s.newTransaction('route'),pin(r,'2'),pin(c,'1'));
 const wire=s.file.project.sheets[0].wires[0].id,connected=s.file;
 assert.throws(()=>s.deleteComponent(s.newTransaction('unsafe-remove'),r),/REROUTE_REQUIRED/);
 assert.deepEqual(s.file,connected);
 s.deleteWire(s.newTransaction('remove-route'),wire);
 assert.equal(s.file.project.sheets[0].wires.length,0);
 assert.equal(s.file.project.nets.length,1);
 s.deleteComponent(s.newTransaction('remove-c'),c);
 assert.equal(s.file.project.components.length,1);
 assert.equal(s.file.project.nets[0].members.length,1);
 assert.equal(s.undo(),true);
 assert.equal(s.file.project.components.length,2);
 assert.equal(s.undo(),true);
 assert.deepEqual(s.file,connected);
});

test('serialized user project refuses spoofed source, duplicate IDs, duplicate layer and invalid µm',()=>{
 const s=newSession();placePair(s);
 const d=s.file;
 const cases=[
   f=>{f.project.provenance.source_sha='e695c415fdced164b0e0c39c5249d030795a0aa6';},
   f=>{f.project.components[1].id=f.project.components[0].id;},
   f=>{f.project.components[1].refdes='R1';},
   f=>{f.project.sheets[0].instances[0].origin_um=[1.25,0];},
   f=>{f.project.sheets[0].layers.push(structuredClone(f.project.sheets[0].layers[0]));}
 ];
 for(const mutate of cases){
   const forged=structuredClone(d);mutate(forged);
   assert.throws(()=>new AuthoringSession(forged));
 }
 assert.deepEqual(s.file,d);
});


test('R5: removing an early Net cannot duplicate a surviving Net name on the next connection',()=>{
 const s=newSession();
 for(let i=0;i<3;i++){
   s.place(s.newTransaction('place-r-'+i),'symbol/resistor.fixed',[100000,50000+i*60000]);
   s.place(s.newTransaction('place-c-'+i),'symbol/capacitor.fixed',[155000,50000+i*60000]);
 }
 const ids=Object.fromEntries(s.file.project.components.map(c=>[c.refdes,c.id]));
 s.connect(s.newTransaction('net-1'),pin(ids.R1,'2'),pin(ids.C1,'1'));
 s.connect(s.newTransaction('net-2'),pin(ids.R2,'2'),pin(ids.C2,'1'));
 const initial=s.file;
 assert.deepEqual(initial.project.nets.map(n=>n.name),['N1','N2']);
 const firstId=initial.project.nets[0].id;
 const firstWire=initial.project.sheets[0].wires.find(w=>w.net_id===firstId);
 assert.ok(firstWire);
 s.deleteWire(s.newTransaction('unroute-net-1'),firstWire.id);
 s.deleteComponent(s.newTransaction('delete-r1'),ids.R1);
 s.deleteComponent(s.newTransaction('delete-c1'),ids.C1);
 assert.deepEqual(s.file.project.nets.map(n=>n.name),['N2']);
 s.connect(s.newTransaction('net-3'),pin(ids.R3,'2'),pin(ids.C3,'1'));
 const names=s.file.project.nets.map(n=>n.name);
 assert.equal(new Set(names).size,names.length,'all user-authored Net names must be unique');
 assert.equal(s.file.project.nets.length,2);
 assert.deepEqual(s.file.project.nets[0].members,[pin(ids.R2,'2'),pin(ids.C2,'1')]);
});

test('R5: imported synthetic ProjectV2 refuses duplicate Net names despite distinct Net IDs',()=>{
 const s=newSession();
 for(let i=0;i<2;i++){
   s.place(s.newTransaction('r-'+i),'symbol/resistor.fixed',[100000,60000+i*80000]);
   s.place(s.newTransaction('c-'+i),'symbol/capacitor.fixed',[155000,60000+i*80000]);
 }
 const ids=Object.fromEntries(s.file.project.components.map(c=>[c.refdes,c.id]));
 s.connect(s.newTransaction('n1'),pin(ids.R1,'2'),pin(ids.C1,'1'));
 s.connect(s.newTransaction('n2'),pin(ids.R2,'2'),pin(ids.C2,'1'));
 const forged=s.file,original=JSON.stringify(forged);
 forged.project.nets[1].name=forged.project.nets[0].name;
 assert.notEqual(forged.project.nets[0].id,forged.project.nets[1].id);
 assert.throws(()=>new AuthoringSession(forged),/DUPLICATE_NET_NAME/);
 assert.equal(JSON.stringify(s.file),original,'invalid import must not mutate original session');
});

test('R5: unplaced catalogue parts cannot declare duplicate physical pin numbers',()=>{
 const forged=newBlankProject();
 const part=forged.project.part_definitions[0];
 part.physical_pins.push(structuredClone(part.physical_pins[0]));
 assert.throws(()=>new AuthoringSession(forged),/DUPLICATE_PHYSICAL_PIN/);
});


test('R5: unplaced symbol catalogue rejects duplicate and unknown physical PinRefs',()=>{
 const duplicate=newBlankProject();
 const symbol=duplicate.project.symbol_definitions[0];
 symbol.pins.push(structuredClone(symbol.pins[0]));
 assert.throws(()=>new AuthoringSession(duplicate),/DUPLICATE_SYMBOL_PIN/);
 const unknown=newBlankProject();
 unknown.project.symbol_definitions[1].pins[0].physical_pin_number='999';
 assert.throws(()=>new AuthoringSession(unknown),/UNKNOWN_PIN/);
});


test('R6: two independent Nets and two A3 sheets survive ProjectV2 reopen with identical Python digest',()=>{
 const session=newSession();
 for(let i=0;i<2;i++){
  session.place(session.newTransaction('r'+i),'symbol/resistor.fixed',[80000,65000+i*85000]);
  session.place(session.newTransaction('c'+i),'symbol/capacitor.fixed',[150000,65000+i*85000]);
 }
 const ids=Object.fromEntries(session.file.project.components.map(c=>[c.refdes,c.id]));
 session.connect(session.newTransaction('wire-one'),pin(ids.R1,'2'),pin(ids.C1,'1'));
 session.connect(session.newTransaction('wire-two'),pin(ids.R2,'2'),pin(ids.C2,'1'));
 const second= session.addSheet(session.newTransaction('new-a3-sheet'));
 session.selectSheet(session.newTransaction('switch-to-second'),second);
 session.place(session.newTransaction('part-second-sheet'),'symbol/resistor.fixed',[95000,90000]);
 const saved=JSON.parse(JSON.stringify(session.file));
 assert.equal(saved.project.sheets.length,2);
 assert.deepEqual(saved.project.sheets.map(s=>s.frame.size_um),[
  [420000,297000],[420000,297000]]);
 assert.equal(saved.project.nets.length,2);
 assert.equal(saved.project.sheets[0].wires.length,2);
 assert.equal(saved.project.sheets[1].instances.length,1);
 assert.equal(saved.project.sheets[1].wires.length,0);
 assert.equal(new Set(saved.project.nets.map(n=>n.name)).size,2);
 assert.equal(saved.project.nets.flatMap(n=>n.members).length,4);
 const pythonDigest=doc=>{
  const py=spawnSync('python',['-c',
   'import json,sys;sys.path.insert(0,"../..");from ui.editor.src.model.contract import validate,digest;d=json.loads(sys.stdin.buffer.read().decode("utf-8"));validate(d);print(digest(d))'
  ],{input:JSON.stringify(doc),encoding:'utf8',timeout:20000});
  assert.equal(py.status,0,py.stderr);
  assert.match(py.stdout,/^[0-9a-f]{64}\s*$/);
  return py.stdout.trim();
 };
 const originalHash=pythonDigest(saved);
 const reopened=new AuthoringSession(JSON.parse(JSON.stringify(saved)));
 assert.deepEqual(reopened.file,saved);
 assert.equal(pythonDigest(reopened.file),originalHash);
 assert.deepEqual(reopened.file.project.nets.map(n=>[n.id,n.name,n.members]),
   saved.project.nets.map(n=>[n.id,n.name,n.members]));
 assert.deepEqual(reopened.file.project.sheets.map(s=>s.wires),
   saved.project.sheets.map(s=>s.wires));
 assert.deepEqual(reopened.file.project.sheets.map(s=>s.instances),
   saved.project.sheets.map(s=>s.instances));
 assert.equal(reopened.file.workspace.active_sheet_id,second);
});

test('R9: native serde_json key ordering preserves authored components, wire and count identity',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.place(s.newTransaction('r9-spare'),'symbol/resistor.fixed',[210000,150000]);
 s.connect(s.newTransaction('r9-route'),pin(r,'2'),pin(c,'1'));
 const authored=s.file;
 const normalize=value=>Array.isArray(value)?value.map(normalize):
  value&&typeof value==='object'
   ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,normalize(value[k])]))
   :value;
 const nativeReload=JSON.parse(JSON.stringify(normalize(authored)));
 assert.notEqual(
  JSON.stringify(nativeReload.project.provenance.expected_counts),
  JSON.stringify(authored.project.provenance.expected_counts),
  'test must reproduce the native lexical serialization key order'
 );
 const reopened=new AuthoringSession(nativeReload);
 assert.deepEqual(reopened.file,nativeReload);
 assert.deepEqual(reopened.file.project.nets,authored.project.nets);
 assert.deepEqual(reopened.file.project.sheets[0].wires,authored.project.sheets[0].wires);
 assert.deepEqual(reopened.file.project.components,authored.project.components);
 assert.equal(reopened.snapshot.wires.length,1);
 const forged=structuredClone(nativeReload);
 forged.project.provenance.expected_counts.nets=0;
 assert.throws(()=>new AuthoringSession(forged),/SOURCE_COUNT_MISMATCH/);
 const extra=structuredClone(nativeReload);
 extra.project.provenance.expected_counts.unexpected=0;
 assert.throws(()=>new AuthoringSession(extra),/SOURCE_COUNT_MISMATCH/);
});


test('R10: A4/A3/A2 physical paper is exact µm and undoable without editing signed Nets',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.connect(s.newTransaction('initial-net'),pin(r,'2'),pin(c,'1'));
 const original=s.file;
 const net=structuredClone(original.project.nets);
 const wires=structuredClone(original.project.sheets[0].wires);
 const oldRevision=s.revision;
 s.setPaper(s.newTransaction('paper-a4'),'A4');
 assert.deepEqual(s.file.project.sheets[0].frame,{size_um:[297000,210000],margin_um:10000,paper:'A4 landscape'});
 assert.equal(s.revision,oldRevision+1);
 s.setPaper(s.newTransaction('paper-a2'),'A2');
 assert.deepEqual(s.file.project.sheets[0].frame.size_um,[594000,420000]);
 assert.deepEqual(s.file.project.nets,net);
 assert.deepEqual(s.file.project.sheets[0].wires,wires);
 const last=s.file;
 assert.throws(()=>s.setPaper(s.newTransaction('repeat'),'A2'),/NO_CHANGE/);
 assert.throws(()=>s.setPaper(s.newTransaction('bad'),'A1'),/UNKNOWN_PAPER/);
 assert.deepEqual(s.file,last);
 assert.equal(s.undo(),true);
 assert.equal(s.file.project.sheets[0].frame.paper,'A4 landscape');
 assert.equal(s.undo(),true);
 assert.deepEqual(s.file,original);
 assert.equal(s.redo(),true);
 assert.equal(s.redo(),true);
 assert.deepEqual(s.file,last);
 assert.deepEqual(s.file.project.nets,net);
});


test('R10: two physical wires reanchor on consented move, preserve distinct Nets and Undo/Redo/reopen',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.place(s.newTransaction('place-r2'),'symbol/resistor.fixed',[55000,150000]);
 const r2=s.file.project.components.find(x=>x.refdes==='R2').id;
 s.connect(s.newTransaction('net-right'),pin(r,'2'),pin(c,'1'));
 s.connect(s.newTransaction('net-left'),pin(r2,'2'),pin(r,'1'));
 const before=s.file;
 assert.equal(before.project.nets.length,2);
 assert.equal(before.project.sheets[0].wires.length,2);
 assert.throws(()=>s.move(s.newTransaction('unapproved'),r,[110000,110000]),
   error=>error.code==='REROUTE_REQUIRED');
 assert.deepEqual(s.file,before);
 const stale=s.newTransaction('stale-before-move');
 s.move(s.newTransaction('consented'),r,[110000,110000],true);
 const after=s.file;
 assert.deepEqual(after.project.nets.map(({id,name,members})=>({id,name,members})),
   before.project.nets.map(({id,name,members})=>({id,name,members})));
 assert.ok(after.project.nets.every(n=>n.route_status==='partial'));
 assert.deepEqual(after.project.components,before.project.components);
 assert.equal(after.project.sheets[0].wires.length,2);
 const originalAnchors=Object.fromEntries(before.project.sheets[0].wires.map(w=>
   [w.id,[w.vertices[0].anchor,w.vertices.at(-1).anchor]]));
 for(const w of after.project.sheets[0].wires){
   assert.deepEqual([w.vertices[0].anchor,w.vertices.at(-1).anchor],originalAnchors[w.id]);
   assert.equal(w.needs_routing_review,true);
   for(const seg of w.segments){
     const a=w.vertices.find(v=>v.id===seg.from_vertex_id).at_um;
     const b=w.vertices.find(v=>v.id===seg.to_vertex_id).at_um;
     assert.ok(a[0]===b[0]||a[1]===b[1]);
   }
   for(const endpoint of [w.vertices[0],w.vertices.at(-1)]){
     if(endpoint.anchor.kind==='pin')
       assert.deepEqual(endpoint.at_um,s.beginWire(endpoint.anchor).at_um);
   }
 }
 assert.throws(()=>s.move(stale,r,[115000,115000],true),/STALE_REVISION/);
 assert.equal(s.undo(),true);
 assert.deepEqual(s.file,before);
 assert.equal(s.redo(),true);
 assert.deepEqual(s.file,after);
 const loaded=new AuthoringSession(after);
 assert.deepEqual(loaded.file,after);
 assert.deepEqual(loaded.file.project.nets,after.project.nets);
});


test('R10: connected 90-degree rotation reanchors each physical pin, fails closed before consent',()=>{
 const s=newSession(),{r,c}=placePair(s);
 s.place(s.newTransaction('r2'),'symbol/resistor.fixed',[55000,150000]);
 const r2=s.file.project.components.find(x=>x.refdes==='R2').id;
 s.connect(s.newTransaction('wire-one'),pin(r,'2'),pin(c,'1'));
 s.connect(s.newTransaction('wire-two'),pin(r2,'2'),pin(r,'1'));
 const baseline=s.file;
 assert.throws(()=>s.rotate(s.newTransaction('deny-turn'),r),
   e=>e.code==='REROUTE_REQUIRED');
 assert.deepEqual(s.file,baseline);
 s.rotate(s.newTransaction('permit-turn'),r,true);
 const rotated=s.file;
 const original=Object.fromEntries(baseline.project.sheets[0].wires.map(w=>
   [w.id,[w.vertices[0].anchor,w.vertices.at(-1).anchor]]));
 const moved=rotated.project.sheets[0].instances.find(i=>i.component_id===r);
 assert.equal(moved.rotation_deg,90);
 assert.equal(rotated.project.nets.length,2);
 assert.ok(rotated.project.nets.every(n=>n.route_status==='partial'));
 assert.deepEqual(rotated.project.nets.map(n=>n.members),baseline.project.nets.map(n=>n.members));
 assert.equal(rotated.project.sheets[0].wires.length,2);
 for(const w of rotated.project.sheets[0].wires){
   assert.deepEqual([w.vertices[0].anchor,w.vertices.at(-1).anchor],original[w.id]);
   assert.equal(w.needs_routing_review,true);
   for(const end of [w.vertices[0],w.vertices.at(-1)])if(end.anchor.kind==='pin')
     assert.deepEqual(end.at_um,s.beginWire(end.anchor).at_um);
 }
 assert.equal(s.undo(),true);assert.deepEqual(s.file,baseline);
 assert.equal(s.redo(),true);assert.deepEqual(s.file,rotated);
 assert.deepEqual(new AuthoringSession(rotated).file,rotated);
});

test('R75 KBD-03: component clipboard copies value and rotation as detached template with fresh refdes',()=>{
 const s=newSession(),{r}=placePair(s);
 const ir=s.file.project.sheets[0].instances.find(i=>i.component_id===r).id;
 s.updateProperty(s.newTransaction('value-r'),ir,'value','4к7');
 const template=s.copyComponent(ir);
 assert.deepEqual(template,{symbol_id:'symbol/resistor.fixed',value:'4к7',rotation_deg:0,mirror_x:false,origin_um:[100000,100000]});
 const origin=s.suggestPasteOrigin(template,[100000,100000],true);
 assert.deepEqual(origin,[110000,110000]);
 assert.equal(s.file.project.sheets[0].instances.length,2);
 const before=s.file;
 const pasted=s.pasteComponent(s.newTransaction('paste-r'),template,origin);
 const sheet=s.file.project.sheets[0];
 const inst=sheet.instances.find(i=>i.id===pasted);
 const comp=s.file.project.components.find(c=>c.id===inst.component_id);
 assert.equal(comp.refdes,'R2');
 assert.equal(comp.value,'4к7');
 assert.notEqual(comp.id,r);
 assert.equal(inst.symbol_id,'symbol/resistor.fixed');
 assert.deepEqual(inst.origin_um,[110000,110000]);
 assert.equal(inst.rotation_deg,0);
 assert.equal(inst.mirror_x,false);
 assert.equal(s.file.project.nets.length,before.project.nets.length);
 assert.equal(sheet.wires.length,0);
 assert.deepEqual(s.file.project.components.find(c=>c.id===r),before.project.components.find(c=>c.id===r));
 assert.deepEqual(s.file.project.provenance.expected_counts,{components:3,nets:0,memberships:0,da1_pins:0,b_graphics:0});
 s.updateProperty(s.newTransaction('change-copy'),pasted,'value','10к');
 s.updateProperty(s.newTransaction('change-source'),ir,'value','2к2');
 assert.equal(template.value,'4к7');
 const secondOrigin=s.suggestPasteOrigin(template,origin,true);
 assert.notDeepEqual(secondOrigin,origin);
 const second=s.pasteComponent(s.newTransaction('paste-again'),template,secondOrigin);
 const secondInst=s.file.project.sheets[0].instances.find(i=>i.id===second);
 const secondComp=s.file.project.components.find(c=>c.id===secondInst.component_id);
 assert.equal(secondComp.refdes,'R3');
 assert.equal(secondComp.value,'4к7');
 assert.deepEqual(secondInst.origin_um,secondOrigin);
 assert.deepEqual(new AuthoringSession(s.file).file,s.file);
});

test('R75 KBD-03: pasted component is never attached to the source Net or geometry',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const ir=s.file.project.sheets[0].instances.find(i=>i.component_id===r).id;
 s.connect(s.newTransaction('wire'),pin(r,'2'),pin(c,'1'));
 const before=s.file;
 const template=s.copyComponent(ir);
 const pasted=s.pasteComponent(s.newTransaction('paste'),template,[110000,150000]);
 const after=s.file;
 assert.equal(after.project.nets.length,before.project.nets.length);
 assert.deepEqual(after.project.nets[0].members,before.project.nets[0].members);
 assert.deepEqual(after.project.sheets[0].wires,before.project.sheets[0].wires);
 const inst=after.project.sheets[0].instances.find(i=>i.id===pasted);
 assert.equal(after.project.nets.some(n=>n.members.some(m=>m.component_id===inst.component_id)),false);
});

test('R75 KBD-03: invalid clipboard, unknown instance and missing paste room are rejected atomically',()=>{
 const s=newSession(),{r}=placePair(s);
 const ir=s.file.project.sheets[0].instances.find(i=>i.component_id===r).id;
 const template=s.copyComponent(ir);
 const before=s.file;
 assert.throws(()=>s.copyComponent('ghost'),e=>e.code==='UNKNOWN_INSTANCE');
 assert.throws(()=>s.pasteComponent(s.newTransaction('bad-value'),{...template,value:1},[1000,1000]),
   e=>e.code==='INVALID_CLIPBOARD');
 assert.throws(()=>s.pasteComponent(s.newTransaction('bad-rot'),{...template,rotation_deg:45},[1000,1000]),
   e=>e.code==='INVALID_CLIPBOARD');
 assert.throws(()=>s.pasteComponent(s.newTransaction('bad-symbol'),{...template,symbol_id:'symbol/nope'},[1000,1000]),
   e=>e.code==='UNKNOWN_SYMBOL');
 assert.throws(()=>s.pasteComponent({...s.newTransaction('stale'),revision:s.revision-1000},template,[110000,110000]),
   e=>e.code==='STALE_REVISION');
 assert.deepEqual(s.file,before);
 const tight=JSON.parse(JSON.stringify(s.file));
 tight.project.sheets[0].frame.size_um=[1000,1000];
 const cramped=new AuthoringSession(tight);
 assert.throws(()=>cramped.suggestPasteOrigin(template,[0,0],true),e=>e.code==='NO_SAFE_PASTE_ORIGIN');
});

test('R75 KBD-03: group clipboard copies complete internal Nets with independent IDs on paste',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const sheet0=s.file.project.sheets[0];
 const ir=sheet0.instances.find(i=>i.component_id===r).id;
 const ic=sheet0.instances.find(i=>i.component_id===c).id;
 s.connect(s.newTransaction('internal'),pin(r,'2'),pin(c,'1'));
 const clipboard=s.copyGroup([ir,ic]);
 assert.equal(clipboard.components.length,2);
 assert.deepEqual(clipboard.anchor,[100000,100000]);
 assert.equal(clipboard.nets.length,1);
 assert.equal(clipboard.nets[0].name,'N1');
 assert.equal(clipboard.wires.length,1);
 assert.equal(clipboard.omittedNetCount,0);
 const origin=s.suggestGroupPasteOrigin(clipboard,[200000,200000],true);
 assert.deepEqual(origin,[210000,210000]);
 const added=s.pasteGroup(s.newTransaction('paste-group'),clipboard,origin);
 assert.equal(added.length,2);
 assert.equal(new Set(added).size,2);
 const pasted=s.file;
 const sheet=pasted.project.sheets[0];
 assert.deepEqual(pasted.project.components.map(x=>x.refdes).sort(),['C1','C2','R1','R2']);
 const refOf=Object.fromEntries(pasted.project.components.map(x=>[x.id,x.refdes]));
 const newNet=pasted.project.nets.find(n=>n.name==='N2');
 assert.ok(newNet);
 assert.equal(newNet.route_status,'partial');
 assert.deepEqual(newNet.members.map(m=>refOf[m.component_id]+'.'+m.physical_pin_number).sort(),['C2.1','R2.2']);
 const srcNet=pasted.project.nets.find(n=>n.name==='N1');
 assert.deepEqual(srcNet.members.map(m=>refOf[m.component_id]+'.'+m.physical_pin_number).sort(),['C1.1','R1.2']);
 assert.equal(pasted.project.provenance.expected_counts.components,4);
 assert.equal(pasted.project.provenance.expected_counts.nets,2);
 assert.equal(pasted.project.provenance.expected_counts.memberships,4);
 const newWire=sheet.wires.find(w=>w.net_id===newNet.id);
 assert.ok(newWire);
 assert.equal(newWire.needs_routing_review,true);
 assert.equal(newWire.mode,'orthogonal');
 assert.notEqual(newWire.id,clipboard.wires[0].id);
 assert.notEqual(newNet.id,srcNet.id);
 assert.equal(newWire.vertices.length,clipboard.wires[0].vertices.length);
 for(const end of [newWire.vertices[0],newWire.vertices.at(-1)]){
  assert.equal(end.anchor.kind,'pin');
  assert.deepEqual(end.at_um,s.beginWire(end.anchor).at_um);
 }
 assert.deepEqual(sheet.instances.filter(i=>added.includes(i.id)).map(i=>i.origin_um).sort((a,b)=>a[0]-b[0]),[[210000,210000],[265000,210000]]);
 assert.deepEqual(new AuthoringSession(pasted).file,pasted);
 assert.equal(s.undo(),true);
 assert.equal(s.file.project.components.length,2);
 assert.equal(s.file.project.nets.length,1);
 assert.equal(s.file.project.sheets[0].wires.length,1);
 assert.equal(s.redo(),true);
 assert.deepEqual(s.file,pasted);
});

test('R75 KBD-03: detached clipboard pastes repeatedly on another sheet and shared Nets are excluded',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const sheet0=s.file.project.sheets[0];
 const ir=sheet0.instances.find(i=>i.component_id===r).id;
 const ic=sheet0.instances.find(i=>i.component_id===c).id;
 s.place(s.newTransaction('place-r2'),'symbol/resistor.fixed',[55000,150000]);
 const r2=s.file.project.components.find(x=>x.refdes==='R2').id;
 s.connect(s.newTransaction('internal'),pin(r,'2'),pin(c,'1'));
 s.connect(s.newTransaction('external'),pin(c,'2'),pin(r2,'1'));
 const clipboard=s.copyGroup([ir,ic]);
 assert.equal(clipboard.nets.length,1);
 assert.equal(clipboard.nets[0].name,'N1');
 assert.equal(clipboard.wires.length,1);
 assert.equal(clipboard.wires[0].net_id,clipboard.nets[0].id);
 assert.equal(clipboard.omittedNetCount,1);
 assert.equal(clipboard.nets.some(n=>n.members.some(m=>m.component_id===r2)),false);
 const sid=s.addSheet(s.newTransaction('add-sheet'));
 assert.equal(typeof sid,'string');
 s.selectSheet(s.newTransaction('go-sheet'),sid);
 assert.equal(s.file.workspace.active_sheet_id,sid);
 const origin=s.suggestGroupPasteOrigin(clipboard,[100000,100000],true);
 assert.deepEqual(origin,[110000,110000]);
 const first=s.pasteGroup(s.newTransaction('paste-first'),clipboard,origin);
 assert.equal(first.length,2);
 const secondOrigin=s.suggestGroupPasteOrigin(clipboard,origin,true);
 assert.notDeepEqual(secondOrigin,origin);
 assert.deepEqual(secondOrigin,[120000,120000]);
 const second=s.pasteGroup(s.newTransaction('paste-second'),clipboard,secondOrigin);
 assert.equal(second.length,2);
 assert.equal(new Set([...first,...second]).size,4);
 const active=s.file.project.sheets.find(sh=>sh.id===sid);
 assert.equal(active.instances.length,4);
 assert.equal(active.wires.length,2);
 assert.equal(active.wires.every(w=>w.needs_routing_review),true);
 assert.equal(s.file.project.sheets[0].instances.length,3);
 assert.equal(s.file.project.sheets[0].wires.length,2);
 assert.equal(s.file.project.components.length,7);
 assert.equal(s.file.project.nets.length,4);
 assert.deepEqual(s.file.project.nets.map(n=>n.name).sort(),['N1','N2','N3','N4']);
 assert.deepEqual(new AuthoringSession(s.file).file,s.file);
 const baseline=s.file;
 assert.throws(()=>s.copyGroup([first[0]]),e=>e.code==='INVALID_GROUP');
 assert.throws(()=>s.copyGroup([first[0],first[0]]),e=>e.code==='INVALID_GROUP');
 assert.throws(()=>s.copyGroup([first[0],'ghost']),e=>e.code==='INVALID_GROUP');
 assert.throws(()=>s.pasteGroup(s.newTransaction('empty'),{...clipboard,components:[]},origin),
   e=>e.code==='INVALID_GROUP');
 const badMember=structuredClone(clipboard);
 badMember.nets[0].members[0].component_id='ghost';
 assert.throws(()=>s.pasteGroup(s.newTransaction('bad-member'),badMember,origin),
   e=>e.code==='INVALID_CLIPBOARD');
 const badWire=structuredClone(clipboard);
 badWire.wires[0].net_id='net-missing';
 assert.throws(()=>s.pasteGroup(s.newTransaction('bad-wire'),badWire,origin),
   e=>e.code==='INVALID_CLIPBOARD');
 assert.deepEqual(s.file,baseline);
});

test('R75 KBD-03: group move is one reversible CAS transaction and refuses attached Nets without consent',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const sheet0=s.file.project.sheets[0];
 const ir=sheet0.instances.find(i=>i.component_id===r).id;
 const ic=sheet0.instances.find(i=>i.component_id===c).id;
 s.connect(s.newTransaction('wire'),pin(r,'2'),pin(c,'1'));
 const baseline=s.file;
 assert.throws(()=>s.moveGroup(s.newTransaction('zero'),[ir,ic],[0,0],true),e=>e.code==='NO_CHANGE');
 assert.throws(()=>s.moveGroup(s.newTransaction('one'),[ir],[1000,0],true),e=>e.code==='INVALID_GROUP');
 assert.throws(()=>s.moveGroup(s.newTransaction('dup'),[ir,ir],[1000,0],true),e=>e.code==='INVALID_GROUP');
 assert.throws(()=>s.moveGroup(s.newTransaction('ghost'),[ir,'ghost'],[1000,0],true),
   e=>e.code==='UNKNOWN_INSTANCE');
 assert.throws(()=>s.moveGroup(s.newTransaction('deny'),[ir,ic],[10000,0]),
   e=>e.code==='GROUP_REROUTE_REQUIRED');
 assert.throws(()=>s.moveGroup(s.newTransaction('huge'),[ir,ic],[1000000000,0],true),
   e=>e.code==='COORDINATE_RANGE');
 assert.deepEqual(s.file,baseline);
 s.moveGroup(s.newTransaction('move'),[ir,ic],[10000,0],true);
 const moved=s.file;
 const instances=moved.project.sheets[0].instances;
 assert.deepEqual(instances.map(i=>i.origin_um).sort((a,b)=>a[0]-b[0]),[[110000,100000],[165000,100000]]);
 assert.deepEqual(instances.map(i=>i.id).sort(),baseline.project.sheets[0].instances.map(i=>i.id).sort());
 assert.deepEqual(moved.project.components,baseline.project.components);
 assert.equal(moved.project.nets.length,1);
 assert.equal(moved.project.nets[0].name,'N1');
 assert.equal(moved.project.nets[0].route_status,'partial');
 assert.deepEqual(moved.project.nets[0].members,baseline.project.nets[0].members);
 const wire=moved.project.sheets[0].wires[0];
 assert.equal(wire.id,baseline.project.sheets[0].wires[0].id);
 assert.equal(wire.net_id,moved.project.nets[0].id);
 assert.equal(wire.needs_routing_review,true);
 assert.deepEqual(wire.vertices.map(v=>v.at_um),[[118000,100000],[157000,100000]]);
 for(const v of [wire.vertices[0],wire.vertices.at(-1)]){
  assert.equal(v.anchor.kind,'pin');
  assert.deepEqual(v.at_um,s.beginWire(v.anchor).at_um);
 }
 assert.deepEqual(wire.vertices.map(v=>v.anchor.component_id+'.'+v.anchor.physical_pin_number).sort(),
   baseline.project.nets[0].members.map(m=>m.component_id+'.'+m.physical_pin_number).sort());
 assert.equal(s.undo(),true);
 assert.deepEqual(s.file,baseline);
 assert.equal(s.redo(),true);
 assert.deepEqual(s.file,moved);
 assert.deepEqual(new AuthoringSession(moved).file,moved);
});

test('R75 KBD-03: unconnected group moves without reroute consent and survives reopening',()=>{
 const s=newSession(),{r,c}=placePair(s);
 const sheet0=s.file.project.sheets[0];
 const ir=sheet0.instances.find(i=>i.component_id===r).id;
 const ic=sheet0.instances.find(i=>i.component_id===c).id;
 const baseline=s.file;
 s.moveGroup(s.newTransaction('free'),[ir,ic],[5000,0]);
 assert.deepEqual(s.file.project.sheets[0].instances.map(i=>i.origin_um).sort((a,b)=>a[0]-b[0]),[[105000,100000],[160000,100000]]);
 assert.deepEqual(s.file.project.components,baseline.project.components);
 assert.equal(s.file.project.nets.length,0);
 assert.deepEqual(new AuthoringSession(s.file).file,s.file);
});

test('R75 KBD-03: sheet switching rejects unknown sheets atomically and keeps the active sheet on add',()=>{
 const s=newSession(),first=s.file.workspace.active_sheet_id;
 const baseline=s.file;
 assert.throws(()=>s.selectSheet(s.newTransaction('bad'),'nope'),e=>e.code==='UNKNOWN_SHEET');
 assert.deepEqual(s.file,baseline);
 const sid=s.addSheet(s.newTransaction('add'));
 assert.equal(typeof sid,'string');
 assert.equal(s.file.project.sheets.length,2);
 assert.equal(s.file.workspace.active_sheet_id,first);
 assert.equal(s.file.project.sheets[1].name,'Лист 2');
 s.selectSheet(s.newTransaction('sel'),sid);
 assert.equal(s.file.workspace.active_sheet_id,sid);
 assert.equal(s.selectSheet(s.newTransaction('back'),first),undefined);
 assert.equal(s.file.workspace.active_sheet_id,first);
 assert.throws(()=>s.selectSheet({...s.newTransaction('stale'),revision:s.revision-1000},sid),
   e=>e.code==='STALE_REVISION');
 assert.equal(s.undo(),true);
 assert.equal(s.file.workspace.active_sheet_id,sid);
 assert.equal(s.redo(),true);
 assert.equal(s.file.workspace.active_sheet_id,first);
 assert.deepEqual(new AuthoringSession(s.file).file,s.file);
});

test('R75 KBD-03: annotations write and delete without touching electrical layers',()=>{
 const s=newSession(),baseline=s.file;
 assert.throws(()=>s.writeText(s.newTransaction('bad-height'),'Текст',[20000,20000],0),
   e=>e.code==='INVALID_TEXT_HEIGHT');
 assert.throws(()=>s.writeText(s.newTransaction('bad-id'),'Текст',[20000,20000],5000,'ghost'),
   e=>e.code==='UNKNOWN_TEXT');
 assert.deepEqual(s.file,baseline);
 const id=s.writeText(s.newTransaction('write'),'  Схема принципиальная  ',[20000,20000],5000);
 assert.equal(typeof id,'string');
 const written=s.file;
 const sheet=written.project.sheets[0];
 const text=sheet.texts.find(t=>t.id===id);
 assert.equal(text.text,'Схема принципиальная');
 assert.deepEqual(text.at_um,[20000,20000]);
 assert.equal(text.height_um,5000);
 assert.equal(text.rotation_deg,0);
 const layer=sheet.layers.find(l=>l.id===text.layer_id);
 assert.equal(layer.kind,'annotation');
 assert.equal(layer.name,'Надписи');
 assert.equal(written.project.components.length,0);
 assert.equal(written.project.nets.length,0);
 assert.equal(sheet.wires.length,0);
 assert.equal(sheet.instances.length,0);
 s.writeText(s.newTransaction('rewrite'),'Обновлённая надпись',[30000,20000],5000,id);
 assert.equal(s.file.project.sheets[0].texts.length,1);
 assert.equal(s.file.project.sheets[0].texts[0].text,'Обновлённая надпись');
 assert.throws(()=>s.deleteText(s.newTransaction('ghost'),'ghost'),e=>e.code==='UNKNOWN_TEXT');
 s.deleteText(s.newTransaction('delete'),id);
 assert.equal(s.file.project.sheets[0].texts.length,0);
 assert.equal(s.undo(),true);
 assert.equal(s.file.project.sheets[0].texts[0].text,'Обновлённая надпись');
 assert.equal(s.redo(),true);
 assert.equal(s.file.project.sheets[0].texts.length,0);
});
