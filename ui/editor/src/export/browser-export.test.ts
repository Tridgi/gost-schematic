import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderProjectPreviewSVG,setPng300Dpi} from './browser-export.ts';

const source=JSON.parse(readFileSync(
  new URL('../../../fixtures/tl494-source-e695-v2.gscad.json',import.meta.url),'utf8'
));
test('frozen E695 physical A3 SVG preserves 23 component instances, source Nets, 62 PinRefs and b ink',()=>{
 const svg=renderProjectPreviewSVG(source,'sheet-1');
 assert.match(svg,/width="420mm" height="297mm" viewBox="0 0 420 297"/);
 assert.match(svg,/data-font-status="unverified-preview"/);
 assert.match(svg,/data-source-net-count="15"/);
 assert.match(svg,/data-authored-wire-count="0"/);
 assert.match(svg,/e695c415fdced164b0e0c39c5249d030795a0aa6/);
 assert.equal((svg.match(/data-layer="symbols"/g)||[]).length,23);
 assert.equal((svg.match(/data-kind="source_b_continuation"/g)||[]).length,2);
 assert.equal((svg.match(/data-layer="wires"/g)||[]).length,0);
 assert.equal((svg.match(/data-layer="explicit-junctions"/g)||[]).length,0);
 const pinrefs=source.project.nets.flatMap((n:{members:unknown[]})=>n.members);
 assert.equal(pinrefs.length,62);
 assert.ok(svg.includes('data-electrical="declared-not-geometry-inferred"'));
});
test('XML metacharacters in source labels are escaped and cannot create a script element',()=>{
 const doc=structuredClone(source);
 doc.project.sheets[0].labels[0].text='<svg onload="alert(1)">& bad';
 const svg=renderProjectPreviewSVG(doc,'sheet-1');
 assert.ok(!svg.includes('<svg onload='));
 assert.ok(svg.includes('&lt;svg onload=&quot;alert(1)&quot;&gt;&amp; bad'));
});
test('unknown version and malformed graphic fail closed',()=>{
 const bad=structuredClone(source);
 bad.format_version=99;
 assert.throws(()=>renderProjectPreviewSVG(bad,'sheet-1'),/INVALID_PROJECT_V2/);
 const badGraph=structuredClone(source);
 badGraph.project.sheets[0].graphics[0].points_um=[[0,0],[0,0]];
 assert.throws(()=>renderProjectPreviewSVG(badGraph,'sheet-1'),/ZERO_LENGTH_GRAPHIC/);
});
test('PNG pHYs is physically 300 DPI and preserves original PNG bytes/chunk order',()=>{
 const raw=new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9RYVFHYAAAAASUVORK5CYII=','base64'));
 const out=setPng300Dpi(raw);
 assert.deepEqual([...out.slice(0,8)],[137,80,78,71,13,10,26,10]);
 assert.equal(Buffer.from(out.slice(12,16)).toString(),'IHDR');
 assert.equal(Buffer.from(out.slice(37,41)).toString(),'pHYs');
 assert.equal(Buffer.from(out.slice(41,45)).readUInt32BE(0),11811);
 assert.equal(Buffer.from(out.slice(45,49)).readUInt32BE(0),11811);
 assert.equal(out[49],1);
 assert.match(Buffer.from(out).toString('latin1'),/IEND/);
 assert.deepEqual(setPng300Dpi(out),out);
 assert.throws(()=>setPng300Dpi(new Uint8Array([1,2,3])),/NOT_PNG/);
});


test('PNG300 encoder rejects invalid chunk CRC, missing IDAT and trailing garbage',()=>{
 const valid=new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9RYVFHYAAAAASUVORK5CYII=','base64'));
 const badIdat=valid.slice();
 badIdat[43]^=1; // corrupt IDAT compressed data without correcting CRC
 assert.throws(()=>setPng300Dpi(badIdat),/INVALID_PNG_CRC/);
 const noIdat=Uint8Array.from([...valid.slice(0,33),...valid.slice(-12)]);
 assert.throws(()=>setPng300Dpi(noIdat),/INVALID_PNG_STRUCTURE/);
 const trailing=Uint8Array.from([...valid,0x61]);
 assert.throws(()=>setPng300Dpi(trailing),/INVALID_PNG_STRUCTURE/);
});

test('OpenGOST A and B export offline with original bytes, license, Cyrillic and physical heights',async()=>{
 const {createHash}=await import('node:crypto');
 const doc=structuredClone(source);
 const sheet=doc.project.sheets[0];
 doc.project.components[0].value='220 Ом & 10 µФ';
 sheet.texts.push({id:'heading',layer_id:'layer-draw',at_um:[320000,221000],
   text:'Питание ±5 В',height_um:3500,rotation_deg:90});
 const expected={
   A:{sha:'f77d96f832b7c902d42fc391fddf15b622c1eadeb263dd31b926888d72e0773a',em:'5.5000'},
   B:{sha:'8307a636e921a3be10d36034581caafd8cf36cb85909b8add21d22f71fcde1f8',em:'5.9500'},
 };
 for(const type of ['A','B'] as const){
   const svg=renderProjectPreviewSVG(doc,'sheet-1',type);
   const encoded=svg.match(/data:font\/ttf;base64,([A-Za-z0-9+/=]+)/)?.[1];
   assert.ok(encoded);
   assert.equal(createHash('sha256').update(Buffer.from(encoded,'base64')).digest('hex'),expected[type].sha);
   assert.ok(svg.includes('font-family:"OpenGOST type '+type+'"'));
   assert.ok(svg.includes('SIL OPEN FONT LICENSE Version 1.1'));
   assert.ok(svg.includes('Levon Melikyan'));
   assert.ok(svg.includes('data-text-id="heading" x="320" y="221" font-size="'+expected[type].em+'" transform="rotate(90 320 221)"'));
   assert.ok(svg.includes('Питание ±5 В</text>'));
   assert.ok(svg.includes('220 Ом &amp; 10 µФ</text>'));
   assert.equal(svg.match(/data-label="refdes"/g)?.length,23);
   if(type==='A')assert.equal(svg,renderProjectPreviewSVG(doc,'sheet-1'));
 }
 sheet.layers[1].printable=false;
 sheet.layers[0].visible=false;
 const hidden=renderProjectPreviewSVG(doc,'sheet-1');
 assert.ok(!hidden.includes('Питание ±5 В')&&!hidden.includes('220 Ом')&&!hidden.includes('data-label='));
});

test('wire and core thicknesses stay distinct in the viewport and physical export',async()=>{
 const {inkWidth}=await import('./labels.ts');
 const camera={s:.008,x:0,y:0};
 const line={from_um:[0,0],to_um:[1000,0]} as const;
 const width=(stroke_um?:number)=>inkWidth({
   from_um:[...line.from_um],to_um:[...line.to_um],stroke_um,
 },camera);
 assert.equal(width(),width(300));
 assert.equal(width(600),width(300)*2);
 const doc=structuredClone(source);
 const symbol=doc.project.symbol_definitions.find((s:{id:string})=>
   s.id===doc.project.sheets[0].instances[0].symbol_id);
 symbol.graphics[0].stroke_um=600;
 const svg=renderProjectPreviewSVG(doc,'sheet-1');
 assert.match(svg,/stroke-width="0\.600"/);
 assert.match(svg,/stroke-width="0\.300"/);
});
