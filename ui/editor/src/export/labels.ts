import type { Component, SheetFrame } from '../model/contract';
import type { CanvasScene, CanvasSymbol, CanvasStroke } from '../canvas/scene-projection.mjs';
import { pinWorld, screen, type Camera, type PointUm, type ScreenPoint } from '../canvas/precision.mjs';
import * as A from './opengost/type-a.ts';
import * as B from './opengost/type-b.ts';
import type { SheetText, Label as SheetLabel } from '../model/contract';

export type FontType='A'|'B';
export const faces={A:{...A,family:'OpenGOST type A'},B:{...B,family:'OpenGOST type B'}};
export function fontSize(type:FontType,capitalHeight:number){
  return capitalHeight*faces[type].units/faces[type].capHeight;
}
export type Annotation=SheetText|SheetLabel;

// Ten pixels of capital height correspond to 2.5 mm at the print projection.
export const labelSize=(type:FontType)=>fontSize(type,10);
export const baseline=5;

function textWidth(text:string,type:FontType,size=labelSize(type)):number {
  const {widths,units}=faces[type];
  let width=0;
  for(const char of text)width+=widths[char.codePointAt(0)!]??units;
  return width*size/units;
}

export function inkWidth(stroke:CanvasStroke,camera:Camera):number {
  return (stroke.stroke_um??300)*Math.max(camera.s,.004);
}

export function localStroke(symbol:CanvasSymbol,p:PointUm,camera:Camera):ScreenPoint {
  const x=symbol.mirror_x?-p[0]:p[0],y=p[1];
  const xy=symbol.rotation_deg===0?[x,y]:symbol.rotation_deg===90?[-y,x]:
    symbol.rotation_deg===180?[-x,-y]:[y,-x];
  return screen([symbol.origin_um[0]+xy[0],symbol.origin_um[1]+xy[1]],camera);
}
type Box={left:number;top:number;right:number;bottom:number};
type Label={id:string;kind:'refdes'|'value';text:string;x:number;y:number};
function span(a:ScreenPoint,b:ScreenPoint,pad:number):Box {
  return {left:Math.min(a.x,b.x)-pad,top:Math.min(a.y,b.y)-pad,
    right:Math.max(a.x,b.x)+pad,bottom:Math.max(a.y,b.y)+pad};
}

// Layout is in screen pixels or a fixed projection for print. Reserve ink,
// contact markers and wire segments before placing references, then nominals.
export function layoutLabels(scene:CanvasScene,parts:Map<string,Component>,camera:Camera,frame:SheetFrame,
  type:FontType,annotations:Annotation[]):Label[]{
  const labels:Label[]=[];
  if(!scene.symbols.length)return labels;
  const start=screen([0,0],camera),end=screen(frame.size_um,camera);
  const margin=Math.max(2,frame.margin_um*camera.s);
  const occupied:Box[]=annotations.map(item=>{
    const {x,y}=screen(item.at_um,camera);
    const rotation='rotation_deg' in item?item.rotation_deg:0;
    const h=('height_um' in item?item.height_um:3500)*camera.s;
    const w=textWidth(item.text,type,fontSize(type,h));
    const dx=rotation===0?w:rotation===90?h:rotation===180?-w:-h;
    const dy=rotation===0?-h:rotation===90?w:rotation===180?h:-w;
    return span({x,y},{x:x+dx,y:y+dy},Math.max(2,h*.3));
  });
  if(end.x-start.x>180&&end.y-start.y>100)
    occupied.push({left:start.x,top:start.y,right:start.x+175,bottom:start.y+20});
  const symbols=scene.symbols.map(symbol=>{
    const points=symbol.strokes.flatMap(line=>[
      localStroke(symbol,line.from_um,camera),localStroke(symbol,line.to_um,camera)
    ]);
    for(const pin of symbol.pins)points.push(screen(pinWorld(symbol,pin.physical_pin_number).at_um,camera));
    if(!points.length)points.push(screen(symbol.origin_um,camera));
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const pad=Math.max(4,...symbol.strokes.map(stroke=>inkWidth(stroke,camera)/2));
    const box={left:Math.min(...xs)-pad,right:Math.max(...xs)+pad,top:Math.min(...ys)-pad,bottom:Math.max(...ys)+pad};
    occupied.push(box);
    return {box,part:parts.get(symbol.component_id),id:symbol.instance_id};
  });
  for(const graphic of scene.graphics)for(const line of graphic.strokes)
    occupied.push(span(screen(line.from_um,camera),screen(line.to_um,camera),2));
  for(const wire of scene.wires){
    const points=new Map(wire.vertices.map(v=>[v.id,screen(v.at_um,camera)]));
    for(const segment of wire.segments){
      const a=points.get(segment.from_vertex_id),b=points.get(segment.to_vertex_id);
      if(a&&b)occupied.push(span(a,b,2));
    }
  }
  for(const junction of scene.junctions){
    const p=screen(junction.at_um,camera);
    occupied.push(span(p,p,4));
  }
  const named=new Set<string>();
  for(const kind of ['refdes','value'] as const){
    const reference=kind==='refdes';
    for(const {box,part,id} of symbols){
      const text=part?.[kind]?.trim();
      if(!text||(!reference&&!named.has(id)))continue;
      const half=Math.ceil(textWidth(text,type)/2)+3;
      const cx=(box.left+box.right)/2,cy=(box.top+box.bottom)/2;
      // Near a margin, allow a long nominal to align with the page edge.
      const center=Math.max(start.x+margin+half,Math.min(cx,end.x-margin-half));
      const above=[center,box.top-13],below=[center,box.bottom+13];
      const right=[box.right+half+1,cy],left=[box.left-half-1,cy];
      const candidates=reference?[above,right,left,below]:[below,right,left,above];
      for(const [x,y] of candidates){
        const bounds={left:x-half,right:x+half,top:y-11,bottom:y+11};
        if(bounds.left<start.x+margin||bounds.right>end.x-margin||
           bounds.top<start.y+margin||bounds.bottom>end.y-margin)continue;
        if(occupied.some(o=>bounds.left<o.right&&bounds.right>o.left&&
          bounds.top<o.bottom&&bounds.bottom>o.top))continue;
        occupied.push(bounds);
        labels.push({id,kind,text,x,y});
        if(reference)named.add(id);
        break;
      }
    }
  }
  return labels;
}
