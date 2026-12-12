/** Validate editor candidates independently of the React library preview.
 * A standard reference identifies the source, not a normative approval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../../../../', import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'gscad-library-'));
const bundle=join(dir,'library.mjs');
async function loadEditor() {
  try {
    await build({
      stdin:{contents:`
        export * from './library/index.ts';
        export * from './session.ts';
        export * from './strict-json.ts';
      `,resolveDir:import.meta.dirname,loader:'ts'},
      bundle:true,platform:'node',format:'esm',target:'node22',outfile:bundle
    });
    return await import(pathToFileURL(bundle).href);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}
const {library,bySymbol,availableSymbols,AuthoringSession,newBlankProject,parseProjectJsonStrict}=await loadEditor();

test('100 unique draft symbols have a traceable standard reference and correct catalogue bindings',()=>{
  assert.equal(library.length,100);
  assert.equal(bySymbol.size,library.length);
  assert.equal(new Set(library.map(x=>x.part.id)).size,library.length);
  assert.equal(new Set(library.map(x=>x.name)).size,library.length);
  const drawings=library.map(({symbol})=>JSON.stringify(
    symbol.graphics.map(g=>[g.kind,g.points_um,g.stroke_um])
  ));
  assert.equal(new Set(drawings).size,library.length,'duplicate symbol drawings');
  const blank=newBlankProject();
  assert.deepEqual(availableSymbols(blank.project),library.map(x=>x.symbol));
  assert.equal(blank.project.symbol_definitions.length,2,'browsing should not install symbols');
  for(const {symbol,part,name,group} of library) {
    assert.ok(name.trim()&&group.trim(),part.id);
    assert.equal(symbol.id,'symbol/'+part.id);
    assert.equal(symbol.part_id,part.id);
    assert.deepEqual(part.symbol_ids,[symbol.id]);
    assert.equal(symbol.status,'draft',symbol.id);
    assert.ok(symbol.standard_refs.some(ref=>/ГОСТ\s+2\.\d{3}[-–]\d{2,4}/u.test(ref)),symbol.id);
  }
  // Existing projects may retain older definitions. Never replace them with
  // a library revision, even when the symbol IDs match.
  const stored=blank.project.symbol_definitions[0];
  stored.revision+=1;
  assert.equal(availableSymbols(blank.project).find(s=>s.id===stored.id),stored);
  blank.project.provenance.status='source_traced_unapproved';
  assert.deepEqual(availableSymbols(blank.project),blank.project.symbol_definitions);
});

function checkPoint(p,id) {
  assert.equal(p.length,2,id);
  assert.ok(p.every(x=>Number.isSafeInteger(x)&&Math.abs(x)<=1e9),id);
}
const normals={left:[-1,0],right:[1,0],top:[0,-1],bottom:[0,1]};

test('integer geometry, nondegenerate strokes and one drawn terminal per physical pin',()=>{
  for(const {symbol:{id,pins,graphics},part} of library) {
    assert.ok(graphics.length&&pins.length,id);
    const points=new Set();
    for(const {kind,points_um,stroke_um} of graphics) {
      assert.ok(Number.isSafeInteger(stroke_um)&&stroke_um>0,id);
      assert.ok(['line','polyline','rect'].includes(kind),id);
      if(kind==='polyline')assert.ok(points_um.length>=2,id);
      else assert.equal(points_um.length,2,id);
      for(const [i,p] of points_um.entries()) {
        checkPoint(p,id);
        points.add(p.join(','));
        if(i>0)assert.ok(p.some((v,k)=>v!==points_um[i-1][k]),id+' zero length');
      }
      if(kind==='rect')assert.ok(points_um[0].every((v,k)=>v!==points_um[1][k]),id+' zero area');
    }
    const numbers=pins.map(p=>p.physical_pin_number);
    assert.equal(new Set(numbers).size,pins.length,id);
    assert.equal(new Set(pins.map(p=>p.at_um.join(','))).size,pins.length,id);
    assert.deepEqual(numbers.sort(),part.physical_pins.map(p=>p.number).sort(),id);
    for(const p of part.physical_pins)assert.ok(p.number.trim()&&p.name.trim(),id);
    for(const p of pins) {
      checkPoint(p.at_um,id);
      assert.ok(Object.hasOwn(normals,p.side),id);
      assert.ok(points.has(p.at_um.join(',')),id+' detached pin '+p.physical_pin_number);
    }
  }
});

// Use Python's production serializer so the editor also sees reordered keys.
// Compare terminal identities against the core catalogue where an ID exists.
function pythonRoundTrip(file) {
  const script=`
import json,sys
from pathlib import Path
from ui.editor.src.model.contract import strict_loads,serialize,validate
d=validate(strict_loads(Path(sys.argv[1]).read_bytes()))
parts={p['id']:p for p in d['project']['part_definitions']}
for path in Path('src/gost_schematic/catalog/parts').glob('*/*.json'):
    source=json.loads(path.read_text(encoding='utf-8'))
    part=parts.get(source['id'])
    if part is None:
        continue
    assert part['reference_prefix']==source['reference_prefix'], path
    names={p['number']:p['name'] for p in part['physical_pins']}
    expected={p['number']:p['name'] for p in source['pins']}
    assert names.keys()==expected.keys(), path
    # The two original ProjectV2 primitives use numeric terminal labels.
    if part['id'] not in ('resistor.fixed','capacitor.fixed'):
        assert names==expected, path
Path(sys.argv[2]).write_bytes(serialize(d))
`;
  const folder=mkdtempSync(join(tmpdir(),'gscad-library-roundtrip-'));
  try {
    const input=join(folder,'input.gscad.json'),output=join(folder,'output.gscad.json');
    writeFileSync(input,JSON.stringify(file));
    const result=spawnSync('python',['-c',script,input,output],{
      cwd:root,timeout:20000,stdio:['ignore','ignore','inherit']
    });
    assert.ifError(result.error);
    assert.equal(result.status,0,'Python contract validation failed');
    return parseProjectJsonStrict(readFileSync(output,'utf8'));
  } finally {
    rmSync(folder,{recursive:true,force:true});
  }
}

test('place the entire catalogue, validate in Python and reopen with all physical anchors intact',()=>{
  const session=new AuthoringSession(newBlankProject());
  session.setPaper(session.newTransaction('paper'),'A2');
  for(const [i,{symbol}] of library.entries()) {
    const origin=[30000+(i%10)*58000,30000+Math.floor(i/10)*39000];
    session.place(session.newTransaction('place-'+symbol.id),symbol.id,origin);
  }
  const saved=session.file;
  assert.equal(saved.project.components.length,library.length);
  assert.equal(saved.project.symbol_definitions.length,library.length);
  assert.equal(saved.project.part_definitions.length,library.length);
  assert.equal(saved.project.nets.length,0);
  const reopened=new AuthoringSession(pythonRoundTrip(saved));
  assert.deepEqual(reopened.file,parseProjectJsonStrict(JSON.stringify(saved)));
  const instances=reopened.file.project.sheets[0].instances;
  assert.equal(instances.length,library.length);
  for(const {symbol_id,component_id,origin_um} of instances) {
    const {symbol}=bySymbol.get(symbol_id);
    for(const {physical_pin_number,at_um,side} of symbol.pins) {
      const pin=reopened.beginWire({component_id,physical_pin_number});
      assert.deepEqual(pin.at_um,at_um.map((v,k)=>v+origin_um[k]),symbol_id);
      assert.deepEqual(pin.normal,normals[side],symbol_id);
      assert.equal(pin.net_id,null,symbol_id);
    }
  }
});
