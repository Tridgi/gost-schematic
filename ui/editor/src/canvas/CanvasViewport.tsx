import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectFileV2 } from '../model/contract';
import { baseline, faces, fontSize, inkWidth, labelSize, layoutLabels, localStroke, type FontType } from '../export/labels.ts';
import type { WiringSnapshot } from '../wires/manual-wire';
import { projectToCanvasScene, type CanvasScene, type CanvasSymbol } from './scene-projection.mjs';
import { pinWorld, screen, zoom, type Camera, type PointUm, type ScreenPoint } from './precision.mjs';
import { createCanvasController, type CanvasController, type CanvasIntent, type CanvasContext } from './controller.mjs';

export type CanvasViewportProps = {
  document: ProjectFileV2;
  fontType?: FontType;
  selectedId?: string|null;
  selectedGroupIds?: readonly string[];
  selectionReset?: number;
  sheetId: string;
  snapshot: WiringSnapshot;
  tool: CanvasContext['tool'];
  gridVisible: boolean;
  snapEnabled: boolean;
  canEdit?: boolean;
  /** No electrical mutation is allowed inside the canvas; the host validates this command. */
  onIntent: (intent: CanvasIntent) => void|boolean;
  onZoomPercent?: (percent: number) => void;
  zoomRequest?: {percent:50|100|200;token:number};
  fitRequest?:number;
  onOpenProperties?: () => void;
  onCopy?: () => void;
  onPaste?: () => void;
  onFitPage?: () => void;
};

// A binary FontFace works offline and under the desktop webview's self-only font policy.
for(const {family,base64} of Object.values(faces)){
  const drawingFont=new FontFace(family,Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));
  document.fonts.add(drawingFont);
}

const DEFAULT_CAMERA:Camera={s:.004,x:24,y:24};
const asCoords=(p:ScreenPoint)=>({x:p.x,y:p.y});
const g2=(n:number)=>Number.isFinite(n)?n:0;
/** Read-only SVG viewport. The canonical physical print/export belongs to #124. */
export function CanvasViewport({document,fontType='A',selectedId,selectedGroupIds=[],selectionReset=0,sheetId,snapshot,tool,gridVisible,snapEnabled,canEdit,onIntent,onZoomPercent,zoomRequest,fitRequest,onOpenProperties,onCopy,onPaste,onFitPage}:CanvasViewportProps){
  const svgRef=useRef<SVGSVGElement|null>(null);
  const [size,setSize]=useState({width:960,height:640});
  const [revision,setRevision]=useState(0);
  const [contextMenu,setContextMenu]=useState<{x:number;y:number;kind:'symbol'|'group'|'blank';revision:number}|null>(null);
  const menuRef=useRef<HTMLDivElement|null>(null);
  const cameraRef=useRef<Camera>({...DEFAULT_CAMERA});
  const scene=useMemo(()=>projectToCanvasScene(document,sheetId),[document,sheetId]);
  // Snapshot carries the real #123 wire edits; original serialized routes are only the initial view.
  const visibleScene=useMemo<CanvasScene>(()=>({...scene,wires:snapshot.wires,junctions:snapshot.junctions,splices:snapshot.splices}),[scene,snapshot]);
  const callbackRef=useRef(onIntent);
  callbackRef.current=onIntent;
  const controllerRef=useRef<CanvasController|null>(null);
  if(!controllerRef.current){
    controllerRef.current=createCanvasController({
      scene:visibleScene,wireSnapshot:snapshot,camera:cameraRef.current,tool,
      gridUm:document.project.settings.grid_step_um,snapEnabled,
      onIntent:intent=>callbackRef.current(intent)
    });
  }
  const controller=controllerRef.current;
  controller.setContext({
    scene:visibleScene,wireSnapshot:snapshot,tool,snapEnabled,
    gridUm:document.project.settings.grid_step_um,onIntent:intent=>callbackRef.current(intent)
  });
  const selectionResetRef=useRef(selectionReset);
  controller.syncSymbolSelection(selectedId??null,selectionResetRef.current!==selectionReset,selectedGroupIds);
  selectionResetRef.current=selectionReset;
  const invalidate=useCallback(()=>{setRevision(n=>n+1)},[]);
  const fittedRef=useRef<string|null>(null);
  const appliedZoomRef=useRef<number|null>(null);
  const appliedZoomTokenRef=useRef<number|null>(null);
  /** Initial camera fits the actual signed E695 scene, not a hardcoded sheet corner.
   * A pin outside the visible viewport is not an actionable CAD endpoint.
   */
  useLayoutEffect(()=>{
    const identity=document.project.id+':'+sheetId+':'+
      document.project.sheets.find(s=>s.id===sheetId)?.frame.size_um.join('x')+':'+fitRequest;
    if(fittedRef.current===identity)return;
    const bounds=svgRef.current?.getBoundingClientRect();
    if(!bounds||bounds.width<100||bounds.height<100)return;
    // The rendered viewBox must use the measured viewport before fitting.
    // Default dimensions and a later ResizeObserver caused shifted clicks.
    if(Math.abs(size.width-bounds.width)>0.5||Math.abs(size.height-bounds.height)>0.5){
      setSize({width:bounds.width,height:bounds.height});return;
    }
    const all:PointUm[]=[];
    // R10: fit the authoritative physical sheet, not just its populated ink.
    // A small populated circuit must not zoom so far that the A4/A3/A2 page
    // and its print margins disappear beyond the viewport.
    const frame=document.project.sheets.find(s=>s.id===sheetId)?.frame;
    if(frame)all.push([0,0],[frame.size_um[0],frame.size_um[1]]);
    for(const symbol of scene.symbols){
      all.push(symbol.origin_um);
      for(const pin of symbol.pins)all.push(pinWorld(symbol,pin.physical_pin_number).at_um);
    }
    for(const g of scene.graphics)for(const stroke of g.strokes){
      all.push(stroke.from_um,stroke.to_um);
    }
    if(!all.length){
      // A new empty A3 sheet must have a stable paper camera BEFORE first
      // placement. Never auto-fit only R1 after its first click: that would
      // unexpectedly relocate the viewport while placing C1.
      const sheet=document.project.sheets.find(s=>s.id===sheetId);
      if(!sheet)return;
      const [paperWidth,paperHeight]=sheet.frame.size_um;
      const scale=Math.min(.02,(bounds.width-64)/paperWidth,(bounds.height-64)/paperHeight);
      const fitted:Camera={s:scale,x:bounds.width/2-paperWidth*scale/2,
        y:bounds.height/2-paperHeight*scale/2};
      controller.setContext({camera:fitted});
      fittedRef.current=identity;
      appliedZoomRef.current=Math.round(scale/DEFAULT_CAMERA.s*100);
      onZoomPercent?.(appliedZoomRef.current);
      invalidate();
      return;
    }
    const minX=Math.min(...all.map(p=>p[0])),maxX=Math.max(...all.map(p=>p[0]));
    const minY=Math.min(...all.map(p=>p[1])),maxY=Math.max(...all.map(p=>p[1]));
    // 32 CSS pixels minimum around all physical contacts, including the source b ink.
    const scale=Math.min(.02,
      (bounds.width-64)/Math.max(1000,maxX-minX),
      (bounds.height-64)/Math.max(1000,maxY-minY));
    const fitted:Camera={
      s:scale,x:bounds.width/2-((minX+maxX)/2)*scale,
      y:bounds.height/2-((minY+maxY)/2)*scale
    };
    controller.setContext({camera:fitted});
    fittedRef.current=identity;
    const fittedPercent=Math.round(fitted.s/DEFAULT_CAMERA.s*100);
    appliedZoomRef.current=fittedPercent;
    onZoomPercent?.(fittedPercent);
    invalidate();
  },[scene,controller,document.project.id,sheetId,fitRequest,size.width,size.height,invalidate,onZoomPercent]);
  useEffect(()=>{
    const root=svgRef.current;
    if(!root||typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(entries=>{
      const rect=entries[0]?.contentRect;
      if(rect&&rect.width>0&&rect.height>0)setSize({width:rect.width,height:rect.height});
    });
    observer.observe(root);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    // Do NOT reinterpret the auto-fit status update as a user-selected 100% zoom.
    // Only a distinct explicit menu token may replace the fitted camera.
    if(fittedRef.current===null||!zoomRequest||
      zoomRequest.token===appliedZoomTokenRef.current)return;
    const current=controller.getState().camera;
    const factor=(DEFAULT_CAMERA.s*zoomRequest.percent/100)/current.s;
    const center={x:size.width/2,y:size.height/2};
    controller.setContext({camera:zoom(current,center,factor)});
    appliedZoomRef.current=zoomRequest.percent;
    appliedZoomTokenRef.current=zoomRequest.token;
    invalidate();
  },[zoomRequest,controller,size.width,size.height,invalidate]);
  const camera=controller.getState().camera;
  cameraRef.current=camera;
  const local=useCallback((e:{clientX:number;clientY:number}):ScreenPoint=>{
    const svg=svgRef.current,ctm=svg?.getScreenCTM();
    if(svg&&ctm){const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
      const at=p.matrixTransform(ctm.inverse());return {x:at.x,y:at.y};}
    const r=svg?.getBoundingClientRect();
    return {x:e.clientX-(r?.left??0),y:e.clientY-(r?.top??0)};
  },[]);
  const eventPoint=(e:ReactPointerEvent<SVGSVGElement>)=>({...local(e),pointerId:e.pointerId,button:e.button,ctrlKey:e.ctrlKey||e.metaKey,shiftKey:e.shiftKey});
  const down=(e:ReactPointerEvent<SVGSVGElement>)=>{
    setContextMenu(null);
    if(controller.down(eventPoint(e))){
      e.preventDefault();e.currentTarget.focus();
      if(!e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.setPointerCapture(e.pointerId);
      invalidate();
    }
  };
  const move=(e:ReactPointerEvent<SVGSVGElement>)=>{controller.move(eventPoint(e));invalidate()};
  const up=(e:ReactPointerEvent<SVGSVGElement>)=>{
    controller.up(eventPoint(e));
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    invalidate();
  };
  const wheel=(e:ReactWheelEvent<SVGSVGElement>)=>{
    setContextMenu(null);
    e.preventDefault();
    if(controller.getState().drag)return;
    controller.setContext({camera:zoom(controller.getState().camera,local(e),e.deltaY<0?1.15:.85)});
    const p=Math.round(controller.getState().camera.s/DEFAULT_CAMERA.s*100);
    appliedZoomRef.current=p;onZoomPercent?.(p);
    invalidate();
  };
  const openContextMenu=(e:ReactMouseEvent<SVGSVGElement>)=>{
    e.preventDefault();setContextMenu(null);
    const kind=controller.contextSelect(local(e));
    if(!kind)return;
    setContextMenu({x:Math.max(6,Math.min(e.clientX,window.innerWidth-246)),
      y:Math.max(6,Math.min(e.clientY,window.innerHeight-255)),kind,revision:snapshot.revision});
    invalidate();
  };
  const dismissMenu=(restoreFocus=false)=>{
    setContextMenu(null);
    if(restoreFocus)svgRef.current?.focus();
  };
  useEffect(()=>{
    if(!contextMenu)return;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!menuRef.current?.contains(event.target))setContextMenu(null);
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();setContextMenu(null);svgRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('keydown',escape,true);
    const blur=()=>setContextMenu(null);
    window.addEventListener('blur',blur);
    return ()=>{
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('blur',blur);
    };
  },[contextMenu]);
  useEffect(()=>{setContextMenu(null)},[snapshot.revision,tool,selectionReset]);
  const runMenu=(action:()=>void)=>{
    if(!contextMenu||contextMenu.revision!==snapshot.revision||tool!=='select'||controller.getState().drag||controller.getState().draft){
      dismissMenu(true);return;
    }
    dismissMenu(true);action();invalidate();
  };
  const menuCommands=contextMenu?[
    {label:'Свойства элемента',key:'properties',enabled:contextMenu.kind==='symbol'&&!!onOpenProperties,run:()=>onOpenProperties?.()},
    {label:'Копировать',key:'copy',enabled:contextMenu.kind!=='blank'&&!!onCopy,run:()=>onCopy?.()},
    {label:'Вставить',key:'paste',enabled:!!onPaste,run:()=>onPaste?.()},
    {label:'Повернуть на 90°',key:'rotate',enabled:contextMenu.kind==='symbol'&&!!canEdit,run:()=>controller.key('r')},
    {label:'Удалить УГО',key:'delete',enabled:contextMenu.kind==='symbol'&&!!canEdit,run:()=>controller.key('Delete')},
    {label:'Вписать лист',key:'fit',enabled:!!onFitPage,run:()=>onFitPage?.()}
  ]:[];
  const dragPreview=controller.symbolDragPreview();
  const dragSource=dragPreview&&visibleScene.symbols.find(s=>s.instance_id===dragPreview.instance_id&&s.component_id===dragPreview.component_id);
  const ghost:CanvasSymbol|null=dragSource&&dragPreview?{...dragSource,origin_um:[
    dragSource.origin_um[0]+dragPreview.delta_um[0],dragSource.origin_um[1]+dragPreview.delta_um[1]
  ]}:null;
  const groupDrag=controller.groupDragPreview();
  const groupGhosts:CanvasSymbol[]=groupDrag?visibleScene.symbols.filter(s=>groupDrag.instance_ids.includes(s.instance_id)).map((s):CanvasSymbol=>({...s,origin_um:[
    s.origin_um[0]+groupDrag.delta_um[0],s.origin_um[1]+groupDrag.delta_um[1]
  ]})):[];
  const marquee=controller.marqueePreview();
  const selectedGroup=new Set(controller.getState().selectedGroup);
  const selectedSymbol=controller.getState().selected;
  const selectedInstanceId=selectedId!==undefined?selectedId:
    selectedSymbol?.kind==='symbol'?selectedSymbol.instance_id:null;
  const vertices=(snapshotWire:WiringSnapshot['wires'][number])=>new Map(snapshotWire.vertices.map(v=>[v.id,v.at_um]));
  const step=document.project.settings.grid_step_um*camera.s;
  const grid=gridVisible&&step>=6&&Number.isFinite(step);
  const sheet=document.project.sheets.find(sh=>sh.id===sheetId);
  const pageFrame=sheet?.frame;
  const annotations=useMemo(()=>sheet?[...sheet.texts,...sheet.labels].filter(item=>
    item.text&&sheet.layers.some(layer=>layer.id===item.layer_id&&layer.visible)):[],[sheet]);
  const parts=useMemo(()=>new Map(document.project.components.map(c=>[c.id,c])),[document.project.components]);
  const labels=useMemo(()=>pageFrame?layoutLabels(visibleScene,parts,camera,pageFrame,fontType,annotations):[],
    [visibleScene,parts,pageFrame,camera.x,camera.y,camera.s,fontType,annotations]);
  const pageStart=screen([0,0],camera);
  const pageEnd=pageFrame
    ?screen([pageFrame.size_um[0],pageFrame.size_um[1]],camera):null;
  const pageW=pageEnd?pageEnd.x-pageStart.x:0;
  const pageH=pageEnd?pageEnd.y-pageStart.y:0;
  const marginUm=pageFrame?.margin_um??0;
  const marginStart=pageFrame?screen([marginUm,marginUm],camera):null;
  const marginEnd=pageFrame?screen([
    pageFrame.size_um[0]-marginUm,pageFrame.size_um[1]-marginUm
  ],camera):null;
  const showMargins=marginStart&&marginEnd&&marginUm>0&&
    marginEnd.x>marginStart.x&&marginEnd.y>marginStart.y;
  // Revision forces deliberate repaint of hover / drag preview without storing any Net state.
  void revision;
  return <>
  <svg ref={svgRef} className="gscad-drawing" role="img" tabIndex={0}
    data-testid="gscad-signed-svg-canvas" aria-label="Редактор электрической схемы, координаты в микрометрах"
    viewBox={`0 0 ${g2(size.width)} ${g2(size.height)}`}
    onPointerDown={down} onPointerMove={move} onPointerUp={up}
    onPointerCancel={e=>{controller.key('Escape');if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);invalidate()}}
    onContextMenu={openContextMenu}
    onWheel={wheel}
    onKeyDown={e=>{
      if(e.defaultPrevented||e.nativeEvent.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
      const key=/^[кК]$/.test(e.key)?'r':e.key;
      if(['Escape','Enter','r','R','Delete','Backspace'].includes(key)&&controller.key(key)){
        e.preventDefault();invalidate();
      }
    }}
    style={{touchAction:'none',outlineOffset:2}}>
    <defs>
      {grid&&<pattern id="cad-grid-um" width={step} height={step}
        patternUnits="userSpaceOnUse"
        patternTransform={`translate(${((camera.x%step)+step)%step} ${((camera.y%step)+step)%step})`}>
        <path d={`M ${step} 0 L 0 0 0 ${step}`} fill="none" stroke="#bbc5cb" strokeWidth={.5}/>
      </pattern>}
    </defs>
    <rect width="100%" height="100%" fill="#edf1f5"/>
    {pageFrame&&pageEnd&&<g className="cad-paper-guide" data-electrical="false"
      aria-label="Границы физического листа" pointerEvents="none">
      <rect data-testid="gscad-paper-outline"
        x={pageStart.x} y={pageStart.y} width={pageW} height={pageH}
        fill="#ffffff" stroke="#66788a" strokeWidth={1.3}/>
      {grid&&<rect data-testid="gscad-paper-grid"
        x={pageStart.x} y={pageStart.y} width={pageW} height={pageH}
        fill="url(#cad-grid-um)" stroke="none"/>}
      {showMargins&&<rect data-testid="gscad-print-margin"
        x={marginStart.x} y={marginStart.y}
        width={marginEnd.x-marginStart.x} height={marginEnd.y-marginStart.y}
        fill="none" stroke="#b6c0ca" strokeWidth={.9} strokeDasharray="5 4"/>}
      {pageW>180&&pageH>100&&<text data-testid="gscad-paper-label"
        x={pageStart.x+8} y={pageStart.y+15}
        fontSize={11} fontFamily="sans-serif" fill="#596c7e">
        {pageFrame.paper} · {pageFrame.size_um[0]/1000}×{pageFrame.size_um[1]/1000} мм
      </text>}
    </g>}
    <g className="non-electrical-source-ink" fill="none" stroke="#947858" strokeWidth={1.2} pointerEvents="none">
      {visibleScene.graphics.map(g=><g key={g.id} data-electrical="false" data-source-role={g.source_role}>
        {g.strokes.map((stroke,i)=>{
          const a=screen(stroke.from_um,camera),b=screen(stroke.to_um,camera);
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/>;
        })}
      </g>)}
    </g>
    <g className="symbol-ugo" fill="none" stroke="#24384b" strokeWidth={1.5} pointerEvents="none">
      {visibleScene.symbols.map(s=><g key={s.instance_id} data-component-id={s.component_id}
        data-selected={String(selectedInstanceId===s.instance_id||selectedGroup.has(s.instance_id))}
        data-testid={'symbol-'+(parts.get(s.component_id)?.refdes??s.component_id)}
        stroke={selectedInstanceId===s.instance_id||selectedGroup.has(s.instance_id)?'#e29225':undefined}>
        {s.strokes.map((stroke,i)=>{
          const a=localStroke(s,stroke.from_um,camera),b=localStroke(s,stroke.to_um,camera);
          const width=inkWidth(stroke,camera);
          return <line key={i} strokeWidth={width} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/>;
        })}
      </g>)}
    </g>
    <g className="electric-wires" fill="none" stroke="#22799e" strokeWidth={1.9} pointerEvents="none">
      {snapshot.wires.map(w=>{
        const map=vertices(w);
        return <g key={w.id} data-wire-id={w.id} data-net-id={w.net_id}>
          {w.segments.map(seg=>{
            const a=map.get(seg.from_vertex_id),b=map.get(seg.to_vertex_id);
            if(!a||!b)throw Error('MISSING_VERTEX');
            const v=screen(a,camera),u=screen(b,camera);
            return <line key={seg.id} data-segment-id={seg.id}
              x1={v.x} y1={v.y} x2={u.x} y2={u.y}/>;
          })}
        </g>;
      })}
    </g>
    <g className="junction-dots" fill="#22799e" pointerEvents="none">
      {snapshot.junctions.map(j=>{
        const p=screen(j.at_um,camera);
        return <circle key={j.id} data-junction-id={j.id} cx={p.x} cy={p.y} r={3.1}/>;
      })}
    </g>
    <g className="cad-sheet-texts" data-electrical="false" pointerEvents="none"
      fontFamily={faces[fontType].family} fill="#20364a"
      style={{userSelect:'none',fontSynthesis:'none',fontKerning:'none'}}>
      {annotations.map(item=>{
        const {x,y}=screen(item.at_um,camera);
        const angle='rotation_deg' in item?item.rotation_deg:0;
        const height='height_um' in item?item.height_um:3500;
        return <text key={item.id} data-text-id={item.id} x={x} y={y}
          transform={angle?`rotate(${angle} ${x} ${y})`:undefined}
          fontSize={fontSize(fontType,height*camera.s)}>{item.text}</text>;
      })}
    </g>
    <g className="cad-component-labels" data-electrical="false" pointerEvents="none"
      fontFamily={faces[fontType].family} fontSize={labelSize(fontType)} textAnchor="middle"
      style={{userSelect:'none',fontSynthesis:'none',fontKerning:'none'}}>
      {labels.map(label=><text key={label.id+':'+label.kind} data-label={label.kind}
        data-instance-id={label.id} x={label.x} y={label.y+baseline}
        fill={label.kind==='refdes'?'#20364a':'#395c74'}>{label.text}</text>)}
    </g>
    <g className="physical-pin-markers" fill="#fff" stroke="#237f69" strokeWidth={1.35} pointerEvents="all">
      {visibleScene.symbols.flatMap(s=>s.pins.map(pin=>{
        const p=screen(pinWorld(s,pin.physical_pin_number).at_um,camera);
        const part=parts.get(s.component_id);
        return <circle key={s.instance_id+':'+pin.physical_pin_number}
          data-testid={'signed-pin-'+s.component_id+'-'+pin.physical_pin_number}
          cx={p.x} cy={p.y} r={3}>
          <title>{part?.refdes} {part?.value} · Вывод {pin.physical_pin_number}</title>
        </circle>;
      }))}
    </g>
    <g className="draft-preview" fill="none" stroke="#d58c27" strokeWidth={1.8}
      strokeDasharray="6 3" pointerEvents="none">
      {controller.preview().slice(1).map((p,i)=>{
        const prev=controller.preview()[i],a=screen(prev,camera),b=screen(p,camera);
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/>;
      })}
    </g>
    {ghost&&<g className="symbol-drag-preview" data-testid="gscad-symbol-drag-preview" data-electrical="false"
      fill="none" stroke="#d58c27" strokeWidth={1.8} strokeDasharray="5 3" opacity={.9} pointerEvents="none">
      {ghost.strokes.map((stroke,i)=>{
        const a=localStroke(ghost,stroke.from_um,camera),b=localStroke(ghost,stroke.to_um,camera);
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/>;
      })}
    </g>}
    {groupGhosts.length>0&&<g className="group-drag-preview" data-testid="gscad-group-drag-preview" data-electrical="false"
      fill="none" stroke="#d58c27" strokeWidth={1.8} strokeDasharray="5 3" opacity={.9} pointerEvents="none">
      {groupGhosts.flatMap(s=>s.strokes.map((stroke,i)=>{
        const a=localStroke(s,stroke.from_um,camera),b=localStroke(s,stroke.to_um,camera);
        return <line key={s.instance_id+':'+i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}/>;
      }))}
    </g>}
    {marquee&&<rect data-testid="gscad-selection-marquee" data-electrical="false" {...marquee}
      fill="#2c82bd" fillOpacity={.12} stroke="#2c82bd" strokeWidth={1}
      strokeDasharray="4 3" pointerEvents="none"/>}
  </svg>
  {contextMenu&&createPortal(<div ref={menuRef} role="menu" aria-label="Контекстное меню схемы"
    data-testid="canvas-context-menu"
    style={{position:'fixed',left:contextMenu.x,top:contextMenu.y,zIndex:1000,width:230,
      maxHeight:'calc(100vh - 12px)',overflowY:'auto',padding:5,border:'1px solid var(--mantine-color-default-border)',
      borderRadius:6,background:'var(--mantine-color-body)',boxShadow:'0 4px 18px #0003'}}
    onKeyDown={e=>{
      const items=[...menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]];
      if(!items.length)return;
      const at=items.indexOf(e.target as HTMLButtonElement);
      if(e.key==='ArrowDown'){e.preventDefault();items[(at+1+items.length)%items.length].focus();}
      if(e.key==='ArrowUp'){e.preventDefault();items[(at-1+items.length)%items.length].focus();}
      if(e.key==='Home'){e.preventDefault();items[0].focus();}
      if(e.key==='End'){e.preventDefault();items[items.length-1].focus();}
    }}>
    {menuCommands.map(cmd=><button type="button" role="menuitem" key={cmd.key}
      data-testid={'context-'+cmd.key} disabled={!cmd.enabled} onClick={()=>runMenu(cmd.run)}
      style={{display:'block',width:'100%',textAlign:'left',padding:'7px 10px',border:0,borderRadius:3,
        background:'transparent',color:'var(--mantine-color-text)',opacity:cmd.enabled?1:.4,
        cursor:cmd.enabled?'pointer':'default'}}>{cmd.label}</button>)}
  </div>,globalThis.document.body)}
  </>;
}
export default CanvasViewport;
