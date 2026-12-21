import {useLocalStorage} from '@mantine/hooks';
import {availableSymbols,bySymbol} from './authoring/library';
import {DocumentDialog} from './components/DocumentDialog';
import {PartsList} from './components/PartsList';
import {printSheet} from './export/print';
import {StartScreen} from './components/StartScreen';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorShell, type CatalogSymbol, type DiagnosticItem, type SelectedInstance,
  type ToolMode, type TreeItem, type InspectorProposal } from './components/EditorShell';
import type { ProjectFileV2, SymbolDefinition } from './model/contract';
import { ManualWireEngine, WireError, constructWire, type PinRef, type PointUm,
  type WiringSnapshot } from './wires/manual-wire';
import { CanvasViewport } from './canvas/CanvasViewport';
import type { CanvasIntent } from './canvas/controller.mjs';
import { commitSegmentDrag, captureSegmentDrag } from './canvas/wire-intents.mjs';
import {AuthoringSession,newBlankProject,type ComponentClipboard,type GroupClipboard} from './authoring/session';
import {nativeDesktopAvailable,nativeOpenProject,nativeSaveProject,nativeSaveAsProject,nativeCloseProject,
  nativeExportProject,type NativeDocumentHandle} from './native/desktop';
import {installNativeCloseGuard} from './native/close-guard';
import {traceNativeClose} from './native/close-trace';
import {parseProjectJsonStrict} from './authoring/strict-json';
import { loadProjectWires } from './wires/project-v2-adapter';
import { projectToCanvasScene } from './canvas/scene-projection.mjs';
import { detectPaperOverflow } from './canvas/paper-bounds.mjs';
import { renderProjectPreviewSVG, renderPreviewPng300 } from './export/browser-export';

const umToMm = (value:number):number => value/1000;
const asPoint = (point:readonly number[]):string => String(umToMm(point[0]))+' '+String(umToMm(point[1]));
function CataloguePreview({symbol}:{symbol:SymbolDefinition}) {
  const points=symbol.graphics.flatMap(g=>g.points_um);
  const x=points.map(p=>p[0]/1000),y=points.map(p=>p[1]/1000);
  const left=Math.min(...x,-6)-1.5,top=Math.min(...y,-4)-1.5;
  const bounds=[left,top,Math.max(...x,6)+1.5-left,Math.max(...y,4)+1.5-top];
  return <svg viewBox={bounds.join(' ')} fill="none" stroke="currentColor" strokeWidth={0.45}
    aria-hidden="true">
    {symbol.graphics.map((graphic,index)=>{
      const strokeWidth=Math.max(.4,graphic.stroke_um/1000);
      const pts=graphic.points_um.map(p=>asPoint(p));
      if(graphic.kind==='rect'){
        const a=graphic.points_um[0],b=graphic.points_um[1];
        return <rect key={index} strokeWidth={strokeWidth} x={umToMm(Math.min(a[0],b[0]))}
          y={umToMm(Math.min(a[1],b[1]))} width={umToMm(Math.abs(a[0]-b[0]))}
          height={umToMm(Math.abs(a[1]-b[1]))}/>;
      }
      return <polyline key={index} strokeWidth={strokeWidth} points={pts.join(' ')} />;
    })}
  </svg>;
}

/** Preserve signed controller bend locations; reject illegal geometry at WireEngine boundary. */
function routeThroughBends(
  start:{at_um:PointUm;normal:PointUm},
  target:{at_um:PointUm;normal:PointUm},
  bends:PointUm[]
):PointUm[] {
  const lead=(at:PointUm,normal:PointUm):PointUm=>
    [at[0]+normal[0]*3000,at[1]+normal[1]*3000];
  const points:PointUm[]=[start.at_um];
  const append=(to:PointUm)=>{
    const prev=points[points.length-1];
    if(prev[0]!==to[0]&&prev[1]!==to[1]){
      const corner:PointUm=[to[0],prev[1]];
      if(corner[0]!==prev[0]||corner[1]!==prev[1])points.push(corner);
    }
    const last=points[points.length-1];
    if(last[0]!==to[0]||last[1]!==to[1])points.push(to);
  };
  append(lead(start.at_um,start.normal));
  bends.forEach(append);
  append(lead(target.at_um,target.normal));
  append(target.at_um);
  return points;
}

/** Frozen source identity excludes mutable route_status and editor presentation. */
function sourceIdentity(file:ProjectFileV2):string {
  const p=file.project;
  return JSON.stringify({
    id:p.id,provenance:p.provenance,parts:p.part_definitions,symbols:p.symbol_definitions,
    components:p.components.map(c=>[c.id,c.source_refdes,c.part_id]),
    nets:p.nets.map(n=>[n.id,n.name,n.members])
  });
}

export default function App() {
  const [dialog,setDialog]=useState<null|'texts'|'rename'|'parts'|{at:readonly [number,number]}>(null);
  const [savedFont,setFont]=useLocalStorage<'A'|'B'>({key:'gscad:ui:font',defaultValue:'A',getInitialValueInEffect:false});
  const fontType=savedFont==='B'?'B':'A';
  const engineRef=useRef<ManualWireEngine|null>(null);
  const authoringRef=useRef<AuthoringSession|null>(null);
  const frozenRef=useRef<ProjectFileV2|null>(null);
  const topologyHashRef=useRef<string|null>(null);
  const fileInputRef=useRef<HTMLInputElement|null>(null);
  const [nativeHandle,setNativeHandle]=useState<NativeDocumentHandle|null>(null);
  const [dirty,setDirty]=useState(false);
  const [hasFile,setHasFile]=useState(false);
  const dirtyRef=useRef(dirty);
  dirtyRef.current=dirty;
  const nativeSaveBusyRef=useRef(false);
  // Include persisted UI settings in the edit clock; domain revisions alone miss them.
  // A separate session clock blocks late native responses from another opened project.
  const contentEpochRef=useRef(0);
  const sessionEpochRef=useRef(0);
  const [document,setDocument]=useState<ProjectFileV2|null>(null);
  const [snapshot,setSnapshot]=useState<WiringSnapshot|null>(null);
  const [tool,setTool]=useState<ToolMode>('select');
  const [placementSymbol,setPlacementSymbol]=useState<string|null>(null);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [groupIds,setGroupIds]=useState<string[]>([]);
  const [selectionReset,setSelectionReset]=useState(0);
  const [propertiesRequest,setPropertiesRequest]=useState(0);
  const [clipboard,setClipboard]=useState<
    {kind:'single';template:ComponentClipboard;anchor:readonly number[]}
    |{kind:'group';template:GroupClipboard;anchor:readonly number[]}
    |null>(null);
  const [,setPending]=useState<PinRef|null>(null);
  const [grid,setGrid]=useState(true),[snap,setSnap]=useState(true);
  const [zoom,setZoom]=useState(1);
  const [zoomRequest,setZoomRequest]=useState<{percent:50|100|200;token:number}|null>(null);
  const [fitRequest,setFitRequest]=useState(0);
  const [history,setHistory]=useState({undo:0,redo:0});
  const [issue,setIssue]=useState('');
  const [demo,setDemo]=useState<ManualWireEngine|null>(null);
  useEffect(()=>{
    if(!dirty)return;
    const guard=(event:BeforeUnloadEvent)=>{
      event.preventDefault();
      event.returnValue='';
    };
    window.addEventListener('beforeunload',guard);
    return()=>window.removeEventListener('beforeunload',guard);
  },[dirty]);
  useEffect(()=>{
    if(!nativeDesktopAvailable())return;
    traceNativeClose('app_effect_mounted',dirtyRef.current,nativeSaveBusyRef.current);
    const beforeUnload=()=>traceNativeClose('browser_beforeunload',dirtyRef.current,nativeSaveBusyRef.current);
    window.addEventListener('beforeunload',beforeUnload);
    return()=>{
      window.removeEventListener('beforeunload',beforeUnload);
      traceNativeClose('app_effect_unmounted',dirtyRef.current,nativeSaveBusyRef.current);
    };
  },[]);
  useEffect(()=>{
    let disposed=false;
    let unlisten:(()=>void)|null=null;
    void installNativeCloseGuard(
      ()=>dirtyRef.current,
      ()=>window.confirm('Есть несохранённые изменения или незавершённое сохранение. Закрыть программу?'),
      ()=>nativeSaveBusyRef.current
    ).then(off=>{
      if(disposed)off?.();else unlisten=off;
    }).catch(error=>{
      if(!disposed)setIssue('NATIVE_CLOSE_GUARD_FAILED: '+String(error));
    });
    return()=>{disposed=true;unlisten?.();};
  },[]);
  useEffect(()=>{
    let alive=true;
    Promise.all([
      fetch('/fixtures/tl494-source-e695-v2.gscad.json').then(r=>{if(!r.ok)throw Error('PROJECT_HTTP_'+r.status);return r.json();}),
      fetch('/fixtures/tl494-source-e695-v2.wiring.json').then(r=>{if(!r.ok)throw Error('WIRE_HTTP_'+r.status);return r.json();})
    ]).then(([loaded,wired])=>{
      const doc=loaded as ProjectFileV2;
      if(doc.format!=='gscad-project'||doc.format_version!==2)throw Error('FORMAT_V2_REQUIRED');
      const engine=new ManualWireEngine(wired as WiringSnapshot);
      if(doc.project.id!==engine.snapshot.project_id)throw Error('PROJECT_ID_MISMATCH');
      if(!alive)return;
      frozenRef.current=structuredClone(doc);
      topologyHashRef.current=engine.snapshot.source_topology_hash;
      setDemo(engine);
    }).catch(()=>{if(alive&&sessionEpochRef.current===0)setIssue('Не удалось загрузить пример TL494. Можно создать проект или открыть свой файл.');});
    return()=>{alive=false;};
  },[]);
  const startDemo=()=>{
    const doc=frozenRef.current;
    if(!doc||!demo)return;
    sessionEpochRef.current++;
    engineRef.current=demo;
    setDocument(structuredClone(doc));setSnapshot(demo.snapshot);
    setGrid(doc.project.settings.grid_visible);setSnap(doc.project.settings.snap_enabled);
    setSelectedId(doc.project.sheets[0]?.instances[0]?.id??null);
    setIssue('Учебный пример TL494. Соедините выводы инструментом «Провод».');
  };
  const activeSheet=document?.project.sheets.find(s=>s.id===document.workspace.active_sheet_id)
    ??document?.project.sheets[0];
  const instances=activeSheet?.instances??[];
  const comps=document?.project.components??[];
  const compsById=new Map(comps.map(c=>[c.id,c]));
  const selectedInst=instances.find(x=>x.id===selectedId);
  const selectedComp=selectedInst?compsById.get(selectedInst.component_id):undefined;
  const selected=selectedInst&&selectedComp&&document?{
    id:selectedInst.id,refdes:selectedComp.refdes,value:selectedComp.value,
    originUm:selectedInst.origin_um,rotationDeg:selectedInst.rotation_deg,
    physicalPins:document.project.part_definitions
      .find(p=>p.id===selectedComp.part_id)?.physical_pins.map(p=>({
        number:p.number,
        netName:document.project.nets.find(n=>n.members.some(m=>
          m.component_id===selectedComp.id&&m.physical_pin_number===p.number))?.name??null
      }))??[]
  } as SelectedInstance:null;
  const catalog=useMemo<CatalogSymbol[]>(()=>{
    if(!document)return [];
    return availableSymbols(document.project).map(symbol=>{
      const entry=bySymbol.get(symbol.id);
      return {
        id:symbol.id,name:entry?.name??symbol.id,category:symbol.part_id,
        group:entry?.group,keywords:[entry?.keywords,entry?.part.reference_prefix,...symbol.standard_refs].join(' '),
        refs:symbol.standard_refs,pinCount:symbol.pins.length,
        approval:symbol.status==='approved'?'approved':symbol.status==='deprecated'?'blocked':'draft',
        thumbnail:<CataloguePreview symbol={symbol}/>
      };
    });
  },[document]);
  const tree=useMemo<TreeItem[]>(()=>{
    if(!document||!activeSheet)return [];
    return [
      {id:activeSheet.id,label:activeSheet.name,kind:'sheet'},
      ...instances.map(i=>({id:i.id,label:compsById.get(i.component_id)?.refdes??i.component_id,
        kind:'instance' as const,indent:1})),
      ...document.project.nets.map(n=>({id:n.id,label:n.name+' · '+(n.route_status==='verified'?'Проверена':n.route_status==='unrouted'?'Без проводников':n.route_status),
        kind:'net' as const,indent:1})),
      ...(snapshot?.wires??[]).map(w=>({id:w.id,label:'Провод '+w.id,
        kind:'wire' as const,indent:1}))
    ];
  },[document,snapshot,activeSheet,instances,compsById]);
  /** Authoring commands replace the entire validated ProjectV2+WireEngine snapshot.
   * The E695 source branch retains its independent immutable topology guard.
   */
  const adoptAuthored=()=>{
    const session=authoringRef.current;if(!session)return;
    engineRef.current=session.engine;
    const next=session.file;
    setDocument(next);setSnapshot(session.snapshot);
    setSelectedId(id=>next.project.sheets.find(sh=>sh.id===next.workspace.active_sheet_id)?.instances.some(i=>i.id===id)?id:null);
    setGroupIds(ids=>{
      const visible=new Set(next.project.sheets.find(sh=>sh.id===next.workspace.active_sheet_id)?.instances.map(i=>i.id)??[]);
      const valid=ids.filter(id=>visible.has(id));return valid.length>1?valid:[];
    });
    setHistory({undo:session.canUndo?1:0,redo:session.canRedo?1:0});
    contentEpochRef.current++;
    setDirty(true);
  };
  const handleNew=()=>{
    if(nativeDesktopAvailable()&&nativeSaveBusyRef.current){
      setIssue('NATIVE_FILE_BUSY: завершите сохранение перед созданием проекта.');return;
    }
    if(dirty&&!window.confirm('Есть несохранённые изменения. Создать новый проект и потерять их?'))return;
    try{
      const session=new AuthoringSession(newBlankProject());
      sessionEpochRef.current++;setClipboard(null);setGroupIds([]);
      contentEpochRef.current++;
      if(nativeHandle)void nativeCloseProject(nativeHandle.handle).catch(()=>{});
      setNativeHandle(null);
      authoringRef.current=session;engineRef.current=session.engine;
      setDocument(session.file);setSnapshot(session.snapshot);
      setSelectedId(null);setPending(null);setPlacementSymbol(null);
      setTool('select');setGrid(true);setSnap(true);setDirty(false);setHasFile(false);
      setHistory({undo:0,redo:0});
      setIssue('Создан пользовательский ProjectV2 A3. Выберите УГО слева и укажите место на листе.');
    }catch(e){setIssue('NEW_PROJECT_FAILED: '+String(e));}
  };
  const refresh=()=>{
    const eng=engineRef.current;if(!eng)return;
    const state=eng.snapshot;
    setSnapshot(state);
    setDocument(file=>{
      if(!file)return file;
      const next=structuredClone(file);
      for(const sheet of next.project.sheets)for(const inst of sheet.instances){
        const c=state.components.find(c=>c.id===inst.component_id);
        if(c){inst.origin_um=[...c.origin_um];inst.rotation_deg=c.rotation;inst.mirror_x=c.mirror_x;}
      }
      return next;
    });
  };
  const mutation=()=>{
    contentEpochRef.current++;
    refresh();setDirty(true);setHistory(h=>({undo:h.undo+1,redo:0}));
    setIssue('Проводник изменён через проверенную транзакцию WireEngine; исходные Nets неизменны.');
  };
  const currentProject=():ProjectFileV2=>{
    if(authoringRef.current){
      const next=authoringRef.current.file;
      next.project.settings.grid_visible=grid;
      next.project.settings.snap_enabled=snap;
      // A full re-import checks exact physical anchors and project invariants.
      new AuthoringSession(next);
      return next;
    }
    const eng=engineRef.current;
    if(!eng||!document||!activeSheet)throw Error('PROJECT_NOT_READY');
    const next=structuredClone(document),sheet=next.project.sheets.find(s=>s.id===activeSheet.id);
    if(!sheet)throw Error('UNKNOWN_SHEET');
    const state=eng.snapshot;
    sheet.wires=structuredClone(state.wires);
    sheet.junctions=structuredClone(state.junctions);
    sheet.splices=structuredClone(state.splices);
    next.project.settings.grid_visible=grid;
    next.project.settings.snap_enabled=snap;
    for(const net of next.project.nets)net.route_status=eng.validateNet(net.id).status;
    if(!frozenRef.current||sourceIdentity(next)!==sourceIdentity(frozenRef.current))
      throw Error('SOURCE_TOPOLOGY_MISMATCH: сохранение запрещено');
    projectToCanvasScene(next,sheet.id);
    const session=loadProjectWires(next,{
      sheet_id:sheet.id,revision:state.revision,
      source_topology_hash:state.source_topology_hash
    });
    return session.materialize(next);
  };
  const activeProjectIdRef=useRef('');
  activeProjectIdRef.current=document?.project.id??'';
  const handleSave=(saveAs=false)=>{
    if(nativeDesktopAvailable()&&nativeSaveBusyRef.current){
      setIssue('NATIVE_SAVE_BUSY: дождитесь завершения файловой операции.');return;
    }
    try {
      const next=currentProject();
      if(nativeDesktopAvailable()){
        const expectedRevision=authoringRef.current?.revision??engineRef.current?.snapshot.revision??0;
        const projectId=next.project.id;
        const saveEpoch=contentEpochRef.current;
        const saveSession=sessionEpochRef.current;
        const previousHandle=nativeHandle?.handle??null;
        const action=saveAs||!nativeHandle
          ?nativeSaveAsProject(next,nativeHandle)
          :nativeSaveProject(nativeHandle,next);
        nativeSaveBusyRef.current=true;
        void action.then(result=>{
          if(activeProjectIdRef.current!==projectId||sessionEpochRef.current!==saveSession){
            void nativeCloseProject(result.handle).catch(()=>{});
            return;
          }
          setNativeHandle(result);setHasFile(true);
          // Save As publishes a new Rust session; the superseded handle must not leak.
          if(previousHandle&&previousHandle!==result.handle)
            void nativeCloseProject(previousHandle).catch(()=>{});
          const actualRevision=authoringRef.current?.revision??engineRef.current?.snapshot.revision??0;
          if(actualRevision===expectedRevision&&contentEpochRef.current===saveEpoch){
            setDirty(false);
            setIssue('NATIVE_SAVED: '+result.filename+'; Python ProjectV2 PASS, ревизия '+result.generation+'.');
          }else setIssue('SAVE_COMPLETED_BUT_DOCUMENT_CHANGED: сохраните последующие изменения отдельно.');
        }).catch(e=>setIssue('NATIVE_SAVE_FAILED: '+String(e)))
          .finally(()=>{nativeSaveBusyRef.current=false;});
        return;
      }
      const payload=JSON.stringify(next,null,2)+'\n';
      const url=URL.createObjectURL(new Blob([payload],{type:'application/json'}));
      const link=window.document.createElement('a');
      link.href=url;link.download='gost-schematic-project-v2.gscad.json';
      window.document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setDirty(false);setHasFile(true);
      setIssue('Проект v2 выгружен как редактируемый JSON; строгий Python IPC для внешних файлов ещё не подключён.');
    }catch(e){setIssue('SAVE_FAILED: '+String(e));}
  };
  const handleExport=async(kind:'svg'|'png300')=>{
    try {
      const next=currentProject();
      const sheet=next.project.sheets.find(s=>s.id===next.workspace.active_sheet_id);
      if(!sheet)throw Error('UNKNOWN_SHEET');
      if(nativeDesktopAvailable()){
        const filename=await nativeExportProject(next,sheet.id,kind);
        setIssue('NATIVE_PYTHON_EXPORT_PREVIEW: '+filename+
          '; физические единицы сохранены, шрифт НЕ сертифицирован по ГОСТ.');
        return;
      }
      const svg=renderProjectPreviewSVG(next,sheet.id,fontType);
      const file=kind==='svg'
        ?new Blob([svg],{type:'image/svg+xml;charset=utf-8'})
        :await renderPreviewPng300(svg,sheet.frame.size_um);
      const url=URL.createObjectURL(file);
      const anchor=window.document.createElement('a');
      anchor.href=url;anchor.download=kind==='svg'?'gost-schematic-preview.svg':'gost-schematic-preview-300dpi.png';
      window.document.body.appendChild(anchor);anchor.click();anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setIssue('Экспорт '+kind.toUpperCase()+' готов: геометрия в мм, Nets/PinRef исходные. PREVIEW: шрифт не верифицирован по ГОСТ.');
    }catch(e){setIssue('EXPORT_FAILED: '+String(e));}
  };
  /** Import path shared by browser file picker and Rust-native selected file.
   * Synthetic projects are mutable only via AuthoringSession; frozen E695 is
   * loaded under the original source lock and cannot acquire foreign Nets.
   */
  const installValidatedProject=(next:ProjectFileV2)=>{
    if(next.format==='gscad-project'&&next.format_version===2&&
       next.project?.provenance?.status==='synthetic'){
      const author=new AuthoringSession(next);
      sessionEpochRef.current++;setClipboard(null);setGroupIds([]);contentEpochRef.current++;
      authoringRef.current=author;engineRef.current=author.engine;
      setDocument(author.file);setSnapshot(author.snapshot);
      setSelectedId(next.project.sheets.find(s=>s.id===next.workspace.active_sheet_id)?.instances[0]?.id??null);
      setGrid(next.project.settings.grid_visible);setSnap(next.project.settings.snap_enabled);
      setTool('select');setPlacementSymbol(null);setPending(null);
      setDirty(false);setHistory({undo:0,redo:0});
      setIssue('Пользовательский ProjectV2 открыт: Nets и физические PinRef прошли проверку.');
      return;
    }
    if(next.format!=='gscad-project'||next.format_version!==2||
       !frozenRef.current||sourceIdentity(next)!==sourceIdentity(frozenRef.current))
      throw Error('SOURCE_TOPOLOGY_MISMATCH: допускается только исходный проект E695');
    const sheet=next.project.sheets[0];
    if(!sheet||next.project.sheets.length!==1)throw Error('MULTISHEET_UNSUPPORTED');
    projectToCanvasScene(next,sheet.id);
    const engine=loadProjectWires(next,{
      sheet_id:sheet.id,revision:0,
      source_topology_hash:topologyHashRef.current??''
    }).engine;
    sessionEpochRef.current++;setClipboard(null);setGroupIds([]);contentEpochRef.current++;
    authoringRef.current=null;engineRef.current=engine;
    setDocument(next);setSnapshot(engine.snapshot);
    setSelectedId(sheet.instances[0]?.id??null);
    setGrid(next.project.settings.grid_visible);setSnap(next.project.settings.snap_enabled);
    setTool('select');setPlacementSymbol(null);setPending(null);
    setDirty(false);setHistory({undo:0,redo:0});
    setIssue('Проверенный ProjectV2 повторно открыт; PinRef и исходные Nets сохранены.');
  };
  const handleOpen=async(file:File|null)=>{
    if(!file)return;
    const pendingSession=sessionEpochRef.current;
    const pendingContent=contentEpochRef.current;
    try {
      if(file.size>8*1024*1024)throw Error('PROJECT_FILE_TOO_LARGE');
      const text=await file.text();
      if(pendingSession!==sessionEpochRef.current||pendingContent!==contentEpochRef.current)
        throw Error('OPEN_REJECTED_CHANGED_DURING_READ');
      const parsed:unknown=parseProjectJsonStrict(text);
      if(!parsed||typeof parsed!=='object')throw Error('INVALID_PROJECT_JSON');
      const next=parsed as ProjectFileV2;
      installValidatedProject(next);setHasFile(true);
      if(nativeHandle)void nativeCloseProject(nativeHandle.handle).catch(()=>{});
      setNativeHandle(null);
    }catch(e){setIssue('OPEN_FAILED: '+String(e));}
  };
  const handleOpenRequest=()=>{
    if(nativeDesktopAvailable()&&nativeSaveBusyRef.current){
      setIssue('NATIVE_FILE_BUSY: завершите сохранение перед открытием.');return;
    }
    if(dirty&&!window.confirm('Изменения не сохранены. Открыть другой файл и потерять правки?'))return;
    if(!nativeDesktopAvailable()){fileInputRef.current?.click();return;}
    const pendingSession=sessionEpochRef.current;
    const pendingContent=contentEpochRef.current;
    void nativeOpenProject().then(result=>{
      if(pendingSession!==sessionEpochRef.current||pendingContent!==contentEpochRef.current){
        void nativeCloseProject(result.handle).catch(()=>{});
        setIssue('NATIVE_OPEN_REJECTED_CHANGED_DURING_DIALOG: изменения проекта не потеряны.');
        return;
      }
      installValidatedProject(result.document);
      if(nativeHandle)void nativeCloseProject(nativeHandle.handle).catch(()=>{});
      setNativeHandle(result);setHasFile(true);
      setIssue('NATIVE_OPENED: '+result.filename+'; Python ProjectV2 PASS.');
    }).catch(e=>{
      if(String(e)!=='CANCELLED')setIssue('NATIVE_OPEN_FAILED: '+String(e));
    });
  };
  /** SVG emits typed intentions; no geometrical intersection changes electrical Nets. */
  const onCanvasIntent=(intent:CanvasIntent)=>{
    const eng=engineRef.current;if(!eng)return;
    const authored=authoringRef.current;
    if(intent.kind==='selectGroup'){
      if(intent.base_revision!==eng.snapshot.revision)return false;
      const ids=[...new Set(intent.instance_ids)];
      if(ids.length!==intent.instance_ids.length||ids.some(id=>!instances.some(i=>i.id===id)))return false;
      setGroupIds(ids.length>1?ids:[]);setSelectedId(ids.length===1?ids[0]:null);
      return true;
    }
    if(intent.kind==='moveGroup'){
      try{
        if(!authored)throw Error('SOURCE_LOCKED: групповое перемещение исходной схемы недоступно');
        if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
        if(intent.instance_ids.length!==groupIds.length||intent.instance_ids.some(id=>!groupIds.includes(id)))throw Error('INVALID_GROUP');
        const ids=new Set(instances.filter(i=>intent.instance_ids.includes(i.id)).map(i=>i.component_id));
        const attached=authored.snapshot.wires.some(w=>[w.vertices[0],w.vertices[w.vertices.length-1]].some(
          v=>v.anchor.kind==='pin'&&ids.has(v.anchor.component_id)));
        if(attached&&!window.confirm('Переместить группу с подключёнными проводниками? Внутренние маршруты будут сдвинуты, внешние перестроены. Требуется проверка трассировки.')){
          setIssue('REROUTE_CANCELLED: перемещение группы отменено.');return false;
        }
        authored.moveGroup(authored.newTransaction('move-group'),intent.instance_ids,intent.delta_um,attached);
        adoptAuthored();setIssue(attached?'REROUTE_REVIEW_REQUIRED: группа перемещена, PinRef и Nets сохранены. Проверьте маршруты.':'Группа перемещена одной транзакцией.');return true;
      }catch(e){setIssue(e instanceof WireError?e.code+': '+e.message:String(e));return false;}
    }
    if(intent.kind==='select')setGroupIds([]);
    if(authored){
      try{
        if(intent.kind==='beginWire'){
          authored.beginWire(intent.pin);
          setPending(intent.pin);setIssue('Выбран первый физический вывод; укажите второй.');
          return true;
        }
        if(intent.kind==='cancelWire'){setPending(null);return true;}
        if(intent.kind==='select'){
        if(!intent.target)setSelectedId(null);
          if(intent.target?.kind==='symbol')setSelectedId(intent.target.instance_id);
          if(intent.target?.kind==='pin'){
            const selectedPin=intent.target.pin;
            const inst=instances.find(i=>i.component_id===selectedPin.component_id);
            if(inst)setSelectedId(inst.id);
          }
          return true;
        }
        if(intent.kind==='placeText'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          setDialog({at:intent.at_um});setTool('select');return true;
        }
        if(intent.kind==='placeSymbol'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          if(!placementSymbol)throw Error('NO_SELECTED_CATALOG_SYMBOL');
          const id=authored.place(authored.newTransaction('place-component'),
            placementSymbol,intent.at_um);
          adoptAuthored();setSelectedId(id);
          setTool('select');setPlacementSymbol(null);
          setIssue('УГО размещено из DRAFT-каталога. Физические выводы сохранены.');
          return true;
        }
        if(intent.kind==='moveInstance'||intent.kind==='rotateInstance'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          const inst=instances.find(i=>i.id===intent.instance_id&&
            i.component_id===intent.component_id);
          if(!inst)throw Error('UNKNOWN_INSTANCE');
          const old=authored.snapshot.components.find(c=>c.id===intent.component_id);
          if(!old)throw Error('UNKNOWN_COMPONENT');
          const attached=authored.snapshot.wires.some(w=>
            [w.vertices[0],w.vertices[w.vertices.length-1]].some(v=>
              v.anchor.kind==='pin'&&v.anchor.component_id===intent.component_id));
          const apply=(consent:boolean)=>{
            const tx=authored.newTransaction('pointer-transform');
            if(intent.kind==='moveInstance'){
              authored.move(tx,intent.component_id,[
                old.origin_um[0]+intent.delta_um[0],
                old.origin_um[1]+intent.delta_um[1]
              ],consent);
            }else authored.rotate(tx,intent.component_id,consent);
          };
          if(attached){
            const approved=window.confirm(
              'К элементу подключены проводники. Перестроить маршруты с сохранением физических PinRef и Nets? '+
              'Все изменённые проводники будут помечены как требующие проверки трассировки.'
            );
            if(!approved){setIssue('REROUTE_CANCELLED: изменение отменено, электрическая модель не изменена.');return false;}
            apply(true);
          }else apply(false);
          adoptAuthored();
          setIssue(attached
            ?'REROUTE_REVIEW_REQUIRED: физические PinRef и Nets сохранены, проверьте новые маршруты.'
            :'Положение УГО изменено валидированной транзакцией.');
          return true;
        }
        if(intent.kind==='commitWire'){
          if(intent.target.kind!=='pin')throw Error('UNBOUND_FREE_NOT_ALLOWED');
          authored.connect(authored.newTransaction('connect-physical-pins'),
            intent.source,intent.target.pin,intent.bend_points_um);
          adoptAuthored();setPending(null);
          setIssue('Выводы соединены: электрический Net назначен транзакционно.');
          return true;
        }
        if(intent.kind==='moveSegment'){
          const snapshot=authored.snapshot;
          const token=intent.token;
          if(token.base_revision!==snapshot.revision||
            token.project_id!==snapshot.project_id||
            token.source_topology_hash!==snapshot.source_topology_hash)
            throw Error('STALE_REVISION');
          const current=captureSegmentDrag(snapshot,token.wire_id,token.segment_id);
          if(current.axis!==token.axis)throw Error('SEGMENT_CHANGED');
          authored.moveSegment(authored.newTransaction('drag-segment'),
            token.wire_id,token.segment_id,intent.delta_um);
          adoptAuthored();setIssue('Проводник перемещён по стабильному ID.');
          return true;
        }
        if(intent.kind==='rejectJunction'){
          setIssue(intent.reason+': нужен явно выбранный физический узел одного Net.');
          return true;
        }
        if(intent.kind==='createJunction'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          authored.createJunction(authored.newTransaction('explicit-junction'),
            intent.selected_segments);
          adoptAuthored();setIssue('Явный Junction построен на подтверждённом Net.');
          return true;
        }
        if(intent.kind==='deleteSymbol'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          const inst=instances.find(i=>i.id===intent.instance_id&&
            i.component_id===intent.component_id);
          if(!inst)throw Error('UNKNOWN_INSTANCE');
          authored.deleteComponent(authored.newTransaction('delete-component'),
            intent.component_id);
          adoptAuthored();setSelectedId(null);
          setIssue('УГО удалено транзакционно; остальные Nets не изменены.');
          return true;
        }
        if(intent.kind==='deleteWire'){
          if(intent.base_revision!==authored.revision)throw Error('STALE_REVISION');
          authored.deleteWire(authored.newTransaction('delete-wire'),intent.wire_id);
          adoptAuthored();setIssue('Проводник удалён с проверкой топологии.');
          return true;
        }
        return false;
      }catch(e){
        setIssue(e instanceof WireError?e.code+': '+e.message:String(e));
        if(intent.kind!=='commitWire')setPending(null);
        return false;
      }
    }
    try {
      if(intent.kind==='beginWire'){
        eng.beginWire(intent.pin);
        setPending(intent.pin);
        setIssue('Начат проводник от физического PinRef.');
        return;
      }
      if(intent.kind==='cancelWire'){setPending(null);return;}
      if(intent.kind==='select'){
        if(!intent.target)setSelectedId(null);
        if(intent.target?.kind==='symbol')setSelectedId(intent.target.instance_id);
        if(intent.target?.kind==='pin'){
          const targetPin=intent.target.pin;
          const chosen=instances.find(i=>i.component_id===targetPin.component_id);
          if(chosen)setSelectedId(chosen.id);
        }
        return;
      }
      if(intent.kind==='rejectJunction'){
        setIssue(intent.reason+': выберите точное пересечение двух проводников на одном Net.');
        return true;
      }
      if(intent.kind==='createJunction'){
        const now=eng.snapshot;
        if(intent.base_revision!==now.revision)throw Error('STALE_REVISION: junction selection is stale');
        let n=now.junctions.length+1;
        while(now.junctions.some(j=>j.id==='manual-junction-'+n)||
              now.splices.some(j=>j.id==='manual-junction-'+n))n++;
        eng.connectCrossingSegmentsById(
          eng.newTransaction('create-junction-'+n),
          intent.selected_segments,'manual-junction-'+n
        );
        mutation();
        setIssue('Junction построен по подтверждённым физическим сегментам одного Net.');
        return true;
      }
      if(intent.kind==='moveInstance'||intent.kind==='rotateInstance'){
        const now=eng.snapshot;
        if(intent.base_revision!==now.revision)throw Error('STALE_REVISION: physical component changed');
        const inst=instances.find(i=>i.id===intent.instance_id&&i.component_id===intent.component_id);
        const c=now.components.find(c=>c.id===intent.component_id);
        if(!inst||!c)throw Error('UNKNOWN_COMPONENT_OR_INSTANCE');
        if(intent.kind==='moveInstance'){
          const next:[number,number]=[c.origin_um[0]+intent.delta_um[0],
            c.origin_um[1]+intent.delta_um[1]];
          eng.moveComponent(eng.newTransaction('move-instance-'+intent.instance_id),c.id,next);
        }else{
          const rotation=((c.rotation+90)%360) as 0|90|180|270;
          eng.rotateAndReanchor(eng.newTransaction('rotate-instance-'+intent.instance_id),
            c.id,rotation,false);
        }
        mutation();return;
      }
      if(intent.kind==='moveSegment'){
        commitSegmentDrag(eng,intent.token,intent.delta_um,
          'canvas-segment-'+intent.token.segment_id+'-'+eng.snapshot.revision);
        mutation();return;
      }
      if(intent.kind==='commitWire'){
        const start=eng.beginWire(intent.source);
        if(intent.target.kind!=='pin')throw Error('FREE_ENDPOINT_NOT_READY: необходим явный режим открытого конца');
        const end=eng.beginWire(intent.target.pin);
        if(start.net_id!==end.net_id)throw Error('NET_CONFLICT: контакты принадлежат разным исходным Nets');
        const points=intent.bend_points_um.length
          ?routeThroughBends(start,end,intent.bend_points_um)
          :eng.previewRoute({kind:'pin',...intent.source},{kind:'pin',...intent.target.pin});
        let index=eng.snapshot.wires.length+1;
        while(eng.snapshot.wires.some(w=>w.id==='manual-'+index))index++;
        const layer=activeSheet?.layers.find(l=>l.kind==='electrical')?.id;
        if(!layer)throw Error('MISSING_ELECTRICAL_LAYER');
        const route=constructWire('manual-'+index,start.net_id,layer,points,
          {kind:'pin',...intent.source},{kind:'pin',...intent.target.pin});
        eng.commitWire(eng.newTransaction('canvas-wire-'+index),route);
        setPending(null);mutation();
      }
    }catch(e){
      setIssue(e instanceof WireError ? e.code+': '+e.message : String(e));
      // A rejected wire transaction must retain the controller's pending source PinRef,
      // allowing correction rather than falsely completing a gesture.
      if(intent.kind!=='commitWire')setPending(null);
      return false;
    }
  };
  const handleUndo=()=>{
    const author=authoringRef.current;
    if(author){if(author.undo()){adoptAuthored();setIssue('Undo: восстановлена целостная модель проекта.');}return;}
    if(engineRef.current?.undo()){
      contentEpochRef.current++;
      refresh();setDirty(true);setHistory(h=>({undo:Math.max(0,h.undo-1),redo:h.redo+1}));setIssue('Undo: отменена транзакция проводника.');}
  };
  const handleRedo=()=>{
    const author=authoringRef.current;
    if(author){if(author.redo()){adoptAuthored();setIssue('Redo: восстановлена целостная модель проекта.');}return;}
    if(engineRef.current?.redo()){
      contentEpochRef.current++;
      refresh();setDirty(true);setHistory(h=>({undo:h.undo+1,redo:Math.max(0,h.redo-1)}));setIssue('Redo: маршрут восстановлен.');}
  };
  const handleCopy=()=>{
    const a=authoringRef.current;
    if(!a||tool!=='select'||(!selectedInst&&groupIds.length<2))return;
    try{
      if(groupIds.length>1){
        const template=a.copyGroup(groupIds);
        setClipboard({kind:'group',template,anchor:[...template.anchor]});
        setIssue('Скопировано УГО: '+template.components.length+'; внутренних цепей: '+template.nets.length+'; внешних цепей исключено: '+template.omittedNetCount+'.');
        return;
      }
      if(!selectedInst)return;
      const template=a.copyComponent(selectedInst.id);
      setClipboard({kind:'single',template,anchor:[...template.origin_um]});
      setIssue('УГО скопировано во внутренний буфер. Электрические связи не копируются.');
    }catch(e){setIssue('COPY_FAILED: '+String(e));}
  };
  const handlePaste=()=>{
    const a=authoringRef.current;
    if(!a||!clipboard||!activeSheet||!document||tool!=='select')return;
    try{
      if(clipboard.kind==='group'){
        const origin=a.suggestGroupPasteOrigin(clipboard.template,clipboard.anchor,snap);
        const ids=a.pasteGroup(a.newTransaction('paste-group'),clipboard.template,origin);
        adoptAuthored();setSelectedId(null);setGroupIds(ids);
        setClipboard({...clipboard,anchor:origin});
        setIssue('Группа вставлена: '+ids.length+' УГО, '+clipboard.template.nets.length+' независимых цепей. Внешних цепей исключено: '+clipboard.template.omittedNetCount+'. Проверьте маршруты.');
        return;
      }
      const origin=a.suggestPasteOrigin(clipboard.template,clipboard.anchor,snap);
      const id=a.pasteComponent(a.newTransaction('paste-component'),clipboard.template,origin);
      adoptAuthored();setGroupIds([]);setSelectedId(id);
      setClipboard({...clipboard,anchor:origin});
      setIssue('УГО вставлено с новым обозначением и без электрических связей.');
    }catch(e){setIssue('PASTE_FAILED: '+String(e));}
  };
  const handleDuplicate=()=>{
    const a=authoringRef.current;
    if(!a||tool!=='select')return;
    try{
      if(groupIds.length>1){
        const t=a.copyGroup(groupIds),origin=a.suggestGroupPasteOrigin(t,t.anchor,snap);
        const ids=a.pasteGroup(a.newTransaction('duplicate-group'),t,origin);
        adoptAuthored();setSelectedId(null);setGroupIds(ids);
        setIssue('Группа продублирована. Внешние цепи не копируются.');
      }else if(selectedInst){
        const t=a.copyComponent(selectedInst.id),origin=a.suggestPasteOrigin(t,t.origin_um,snap);
        const id=a.pasteComponent(a.newTransaction('duplicate-component'),t,origin);
        adoptAuthored();setGroupIds([]);setSelectedId(id);
        setIssue('Создана независимая копия УГО.');
      }
    }catch(e){setIssue('DUPLICATE_FAILED: '+String(e));}
  };
  const handleSelectAll=()=>{
    setGroupIds(instances.length>1?instances.map(i=>i.id):[]);
    setSelectedId(instances.length===1?instances[0].id:null);
  };
  const fileInput=<input ref={fileInputRef} type="file" accept=".json,.gscad" data-testid="project-file-input"
        style={{display:'none'}} onChange={e=>{
          void handleOpen(e.currentTarget.files?.[0]??null);
          e.currentTarget.value='';
        }}/>;
  if(!document||!snapshot||!activeSheet)return <>
    {fileInput}
    <StartScreen onNew={handleNew} onOpen={handleOpenRequest} ready={!!demo}
      onDemo={startDemo} onImport={json=>{
        if(new Blob([json]).size>8*1024*1024)throw Error('PROJECT_FILE_TOO_LARGE');
        installValidatedProject(parseProjectJsonStrict(json) as ProjectFileV2);
        setDirty(true);
      }} issue={issue.includes('OPEN_FAILED')
        ?'Не удалось открыть проект. Выберите файл GOST Schematic версии 2 (.gscad.json).':issue}/>
  </>;
  const overflow=detectPaperOverflow(
    projectToCanvasScene(document,activeSheet.id),snapshot,activeSheet.frame.size_um);
  const diagnostics:DiagnosticItem[]=[
    {id:'integration',severity:'info',message:issue},
    {id:'routed',severity:'warning',message:'Исходных Nets: '+document.project.nets.length+
      '; сейчас без маршрута: '+snapshot.nets.filter(n=>
        engineRef.current?.validateNet(n.id).status==='unrouted').length+
      '. Отсутствие ошибок ERC не доказано.'}
  ];
  if(overflow.total>0)diagnostics.push({id:'paper-overflow',severity:'warning',
    message:'За пределами физического листа: '+overflow.symbols.length+' УГО, '+
      overflow.wires.length+' проводников, '+overflow.graphics.length+' графических объектов; '+
      (overflow.junctions.length+overflow.splices.length)+' узлов. Экспорт должен быть проверен.'});
  const close=()=>setDialog(null);
  const switchSheet=(id:string)=>{
    const author=authoringRef.current;
    if(!author||activeSheet.id===id)return;
    author.selectSheet(author.newTransaction('switch-sheet'),id);
    adoptAuthored();setClipboard(null);setSelectionReset(n=>n+1);setGroupIds([]);setSelectedId(null);setTool('select');setPlacementSymbol(null);setPending(null);
  };
  const editor=authoringRef.current;
  const canCopy=!!editor&&tool==='select'&&(!!selectedInst||groupIds.length>1);
  const clipboardSummary=clipboard?.kind==='group'
    ?'Буфер: '+clipboard.template.components.length+' УГО · '+clipboard.template.nets.length+' внутренних цепей · '+clipboard.template.omittedNetCount+' внешних исключено'
    :clipboard?.kind==='single'?'Буфер: 1 УГО без связей':undefined;
  const dialogView=dialog==='parts'
    ?<PartsList file={document} onSelect={(sheetId,id)=>{switchSheet(sheetId);setSelectedId(id);}} onClose={close}/>
    :dialog&&editor?<DocumentDialog file={document} mode={dialog} onClose={close}
      onRename={(projectName,sheetName)=>{
        editor.rename(editor.newTransaction('rename'),projectName,sheetName);adoptAuthored();
      }}
      onWrite={(text,at,height,id)=>{
        editor.writeText(editor.newTransaction('annotation'),text,at,height,id);adoptAuthored();
      }}
      onDelete={id=>{editor.deleteText(editor.newTransaction('delete-annotation'),id);adoptAuthored();}}/>:null;
  const transform=(kind:'rotateInstance'|'deleteSymbol')=>{
    if(selectedInst)onCanvasIntent({kind,component_id:selectedInst.component_id,
      instance_id:selectedInst.id,base_revision:snapshot.revision});
  };
  return <EditorShell
    dialog={dialogView} fontType={fontType} onFontType={setFont}
    onRename={()=>setDialog('rename')} onTexts={()=>setDialog('texts')} onParts={()=>setDialog('parts')}
    onPrint={()=>{
      try{
        const svg=renderProjectPreviewSVG(currentProject(),activeSheet.id,fontType);
        void printSheet(svg,activeSheet.frame.size_um).catch(()=>setIssue('PRINT_FAILED: ошибка подготовки листа.'));
      }catch{setIssue('PRINT_FAILED: проверьте документ.');}
    }}
    onRotate={()=>transform('rotateInstance')} onDelete={()=>transform('deleteSymbol')}
    onDuplicate={canCopy?handleDuplicate:undefined}
    groupSelectionIds={groupIds} clipboardSummary={clipboardSummary}
    projectName={document.project.title} hasFile={hasFile} dirty={dirty}
    baseRevision={String(snapshot.revision)} sheets={document.project.sheets.map(s=>({id:s.id,title:authoringRef.current?s.name:"TL494 · Учебный пример"}))}
    activeSheetId={activeSheet.id} catalog={catalog} tree={tree}
    selected={selected} diagnostics={diagnostics}
    propertiesRequest={propertiesRequest}
    onCopy={canCopy?handleCopy:undefined}
    onPaste={editor&&clipboard&&tool==='select'?handlePaste:undefined}
    onSelectAll={tool==='select'?handleSelectAll:undefined}
    canvas={<div className="gscad-canvas-wrapper">
      {fileInput}
      <CanvasViewport key={sessionEpochRef.current+':'+activeSheet.id}
        document={document} selectedId={selectedId} selectedGroupIds={groupIds} selectionReset={selectionReset}
        fontType={fontType} snapshot={snapshot} sheetId={activeSheet.id} canEdit={!!editor}
        tool={tool} gridVisible={grid} snapEnabled={snap}
        zoomRequest={zoomRequest??undefined} fitRequest={fitRequest}
        onIntent={onCanvasIntent} onZoomPercent={percent=>setZoom(percent/100)}
        onOpenProperties={()=>setPropertiesRequest(n=>n+1)}
        onCopy={canCopy?handleCopy:undefined}
        onPaste={editor&&clipboard&&tool==='select'?handlePaste:undefined}
        onFitPage={()=>setFitRequest(n=>n+1)}/>
      {tool==='text'&&<div className="gscad-tool-hint" role="status">Нажмите на лист, чтобы добавить надпись · Esc — отменить</div>}
      {tool==='place'&&<div className="gscad-tool-hint" role="status">Укажите место на листе · Esc — отменить</div>}
      {overflow.total>0&&<div data-testid="gscad-paper-warning"
        className="gscad-paper-warning" role="status">
        За пределами листа: {overflow.symbols.length} УГО, {overflow.wires.length} проводников,
        {overflow.graphics.length} графических объектов. Проверьте расположение и экспорт.
      </div>}
      {/(?:REJECTED|NET_CONFLICT|SOURCE_LOCKED|STALE_|UNKNOWN_|REROUTE_|MISMATCH|NOT_READY|ERROR|FAILED|DUPLICATE_|INVALID_)/.test(issue)
        && <div className="gscad-error-banner" role="alert">{issue}</div>}
    </div>}
    tool={tool} gridVisible={grid} snapEnabled={snap} zoomPercent={Math.round(zoom*100)}
    onZoomPercent={percent=>{setZoom(percent/100);
      setZoomRequest(old=>({percent,token:(old?.token??0)+1}));}}
    onFitPage={()=>setFitRequest(n=>n+1)}
    canUndo={history.undo>0} canRedo={history.redo>0} canSave={true} exportReady={true}
    inspectorError={null}
    onToolChange={mode=>{
      if(mode==='text'&&!editor){setIssue('SOURCE_LOCKED: добавлять надписи можно в новом проекте.');return;}
      setTool(mode);setPending(null);setPlacementSymbol(null);if(mode!=='select')setGroupIds([]);}}
    onToggleGrid={value=>{
      if(value!==grid){contentEpochRef.current++;setDirty(true);}
      setGrid(value);
    }} onToggleSnap={value=>{
      if(value!==snap){contentEpochRef.current++;setDirty(true);}
      setSnap(value);
    }}
    onPlaceSymbol={id=>{
      if(!authoringRef.current){setIssue('SOURCE_LOCKED: E695 нельзя дополнять новыми исходными PinRef.');return;}
      setGroupIds([]);setPlacementSymbol(id);setTool('place');setIssue('Кликните на листе для размещения '+id+' (DRAFT).');
    }}
    onSelectTreeItem={id=>{const i=instances.find(v=>v.id===id);
      setSelectionReset(n=>n+1);
      setGroupIds([]);setSelectedId(i?.id??null);
      if(!i)setIssue('Структура: '+id);}}
    onSelectSheet={id=>{
      try{switchSheet(id);}catch(e){setIssue('SHEET_REJECTED: '+String(e));}
    }}
    onInspectorProposal={(edit:InspectorProposal)=>{
      const eng=engineRef.current;
      try{
        const author=authoringRef.current;
        if(author){
          if(String(author.revision)!==edit.baseRevision)throw Error('STALE_REVISION');
          const inst=instances.find(i=>i.id===edit.instanceId);
          if(!inst)throw Error('UNKNOWN_INSTANCE');
          const tx=author.newTransaction('inspector-'+edit.kind);
          if(edit.kind==='propose-origin-axis'){
            const old=author.snapshot.components.find(c=>c.id===inst.component_id);
            if(!old)throw Error('UNKNOWN_COMPONENT');
            const at:[number,number]=[...old.origin_um];
            at[edit.axis==='x'?0:1]=edit.um;
            const attached=author.snapshot.wires.some(w=>
              [w.vertices[0],w.vertices[w.vertices.length-1]].some(v=>
                v.anchor.kind==='pin'&&v.anchor.component_id===inst.component_id));
            if(attached&&!window.confirm(
              'Этот элемент подключён. Перестроить проводники с сохранением Nets и PinRef? '+
              'Маршруты потребуют повторной проверки.'
            )){
              setIssue('REROUTE_CANCELLED: координаты и Nets не изменены.');
              return;
            }
            author.move(tx,inst.component_id,at,attached);
          }else if(edit.kind==='propose-refdes')
            author.updateProperty(tx,edit.instanceId,'refdes',edit.refdes);
          else author.updateProperty(tx,edit.instanceId,'value',edit.value);
          adoptAuthored();setIssue('Инспектор: изменения сохранены через CAS ProjectV2.');
          return;
        }
        if(!eng)throw Error('PROJECT_NOT_READY');
        if(String(eng.snapshot.revision)!==edit.baseRevision)throw Error('STALE_REVISION');
        if(edit.kind!=='propose-origin-axis')
          throw Error('INSPECTOR_ATTRIBUTE_NOT_READY: изменение обозначений пока заблокировано');
        const instance=instances.find(i=>i.id===edit.instanceId);
        if(!instance)throw Error('UNKNOWN_INSTANCE');
        const component=eng.snapshot.components.find(c=>c.id===instance.component_id);
        if(!component)throw Error('UNKNOWN_COMPONENT');
        const next:[number,number]=[...component.origin_um];
        next[edit.axis==='x'?0:1]=edit.um;
        eng.moveComponent(eng.newTransaction('inspector-origin-'+edit.instanceId),component.id,next);
        mutation();
      }catch(e){setIssue('INSPECTOR_REJECTED: '+String(e));}
    }}
    onUndo={handleUndo} onRedo={handleRedo}
    onNew={handleNew}
    activePaper={activeSheet.frame.paper.split(' ')[0] as 'A4'|'A3'|'A2'}
    onPaperChange={authoringRef.current?paper=>{
      try{
        const a=authoringRef.current!;
        a.setPaper(a.newTransaction('set-paper-'+paper),paper);
        adoptAuthored();
        setIssue('Формат активного листа: '+paper+' (альбомный). Геометрия Nets и PinRef сохранена.');
      }catch(e){setIssue('PAPER_CHANGE_REJECTED: '+String(e));}
    }:undefined}
    onAddSheet={authoringRef.current?()=>{
      try{const a=authoringRef.current!;a.addSheet(a.newTransaction('add-sheet'));
        adoptAuthored();setIssue('Добавлен новый лист A3.');}
      catch(e){setIssue('ADD_SHEET_FAILED: '+String(e));}
    }:undefined}
    onOpen={handleOpenRequest} onSave={()=>handleSave(false)}
    onSaveAs={()=>handleSave(true)}
    onExport={format=>{void handleExport(format)}}
  />;
}
