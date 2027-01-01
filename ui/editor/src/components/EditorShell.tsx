import { useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ActionIcon, AppShell, Badge, Button, Divider, Group, MantineProvider, Menu,
  Modal, NavLink, ScrollArea, SegmentedControl, Stack, Switch, Tabs,
  Text, TextInput, Tooltip, useAppShellResize
} from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import {
  AlertTriangle, Cable, FileDown, FolderTree, Grid3X3, Hand,
  Magnet, Menu as MenuIcon, MousePointer2, Save, Search, Settings2,
  Undo2, Redo2, Type as TypeIcon, Moon, Sun, CircleDot
} from 'lucide-react';
import type {TopologyInventory} from '../authoring/topology-inventory.mjs';
import type {LayoutPreview} from '../authoring/session';
import { normalizeDockLayout, DOCK_LAYOUT_KEY, type DockLayout } from '../theme/layout';
import { formatMillimetres, parseMillimetres } from './inspector-units';
import { resolveShellShortcut, shortcutKey } from './shortcuts';
import { AboutDialog } from './AboutDialog';
import '../theme/design-tokens.css';

export type ToolMode = 'select' | 'wire' | 'text' | 'pan' | 'junction' | 'place';
export type CatalogSymbol = {
  id: string; name: string; category: string; family?:string; approval: 'draft' | 'approved' | 'blocked';
  /** Trusted SVG ReactNode from canonical catalogue renderer; no icon-based UGO substitution. */
  thumbnail: ReactNode;
};
export type TreeItem = { id: string; label: string; kind: 'sheet' | 'instance' | 'net' | 'wire' | 'graphic'; indent?: number };
export type SelectedInstance = {
  id: string; refdes: string; value: string; originUm: readonly [number,number];
  rotationDeg: 0|90|180|270; physicalPins: readonly { number:string; netName:string|null }[];
};
export type DiagnosticItem = {id:string; severity:'error'|'warning'|'info'; message:string;code?:string;instanceId?:string};
const diagnosticLabels={error:'Ошибка',warning:'Предупреждение',info:'Сведения'} as const;
const diagnosticHints:Record<string,string>={
  ERC_UNASSIGNED_PIN:'Если эти выводы должны работать в схеме, подключите их. Намеренно свободные выводы можно оставить.',
  ERC_UNROUTED_NET:'Проложите проводники между выводами указанной цепи.',
  ERC_PARTIAL_NET:'Проверьте, что все выводы цепи соединены на листе.',
  ERC_FREE_ENDPOINT:'Подключите свободный конец к нужному выводу или узлу либо удалите лишний провод.',
  DRC_WIRE_SYMBOL_INK:'Переложите провод вокруг УГО. Входите в УГО только через вывод.',
  DRC_WIRE_SYMBOL_TEXT:'Отведите провод от надписи, чтобы её можно было прочитать.',
  DRC_SYMBOL_BOUNDS:'Раздвиньте элементы, если их линии или подписи перекрываются.',
  DRC_PAPER_OVERFLOW:'Переместите объекты внутрь листа или выберите формат побольше и перепроверьте экспорт.',
};

export type InspectorProposal =
  | {kind:'propose-origin-axis';instanceId:string;axis:'x'|'y';um:number;baseRevision:string}
  | {kind:'propose-refdes';instanceId:string;refdes:string;baseRevision:string}
  | {kind:'propose-value';instanceId:string;value:string;baseRevision:string};

/** The host owns all electrical topology, source PinRefs, command validation and actual persistence. */
export type EditorShellProps = {
  canInstallUpdate?:()=>boolean;
  projectName:string;dirty:boolean;baseRevision:string;topology?:TopologyInventory;onBuildNetRail?:(netId:string)=>void;onBuildNetTree?:(netId:string)=>void;onRouteInitialNet?:(netId:string)=>void;onRouteInitialBatch?:(netIds:readonly string[])=>void;onPrepareInitialRouting?:()=>void;onPreviewHubPlacement?:()=>void;onPreviewFunctionalRouting?:(extended?:boolean)=>void;onPreviewRouteRefinement?:(extended?:boolean)=>void;onPreviewRailRefinement?:()=>void;onPreviewDetourRefinement?:(crossingOnly?:boolean,spacingOnly?:boolean)=>void;onPreviewInitialBatch?:(netIds:readonly string[],controlled?:boolean)=>void;
  sheets:readonly {id:string;title:string}[];activeSheetId:string;
  catalog:readonly CatalogSymbol[];tree:readonly TreeItem[];
  catalogMissingCount?:number;onCatalogUpgrade?:()=>void;
  selected:SelectedInstance|null;groupSelectionIds?:readonly string[];diagnostics:readonly DiagnosticItem[];diagnosticCounts?:{error:number;warning:number;info:number};
  diagnosticScope?:{incomplete:boolean;omitted:number};lastOperation?:string;
  clipboardSummary?:string;
  canvas:ReactNode;tool:ToolMode;gridVisible:boolean;snapEnabled:boolean;
  cursorUm?:readonly [number,number];zoomPercent?:number;onZoomPercent?:(percent:50|100|200)=>void;
  onFitPage?:()=>void;
  canUndo:boolean;canRedo:boolean;canSave:boolean;exportReady:boolean;
  /** Authoritative CAS rejection/validation feedback from host model, not optimistically hidden. */
  inspectorError?:string|null;
  onToolChange:(tool:ToolMode)=>void;
  onToggleGrid:(v:boolean)=>void;onToggleSnap:(v:boolean)=>void;
  onPlaceSymbol:(symbolId:string)=>void;onSelectTreeItem:(id:string)=>void;
  onSelectSheet:(id:string)=>void;onInspectorProposal:(edit:InspectorProposal)=>void;
  onUndo:()=>void;onRedo:()=>void;onSave:()=>void;
  onCopy?:()=>void;onPaste?:()=>void;
  propertiesRequest?:number;onSelectAll?:()=>void;onDuplicate?:()=>void;
  textRequest?:{at:readonly [number,number];edit?:{id:string;value:string;height:number;rotation:0|90|180|270}}|null;
  onCancelText?:()=>void;onAddText?:(value:string,height:number,at:readonly [number,number],rotation:0|90|180|270)=>boolean;onDeleteText?:()=>boolean;
  pinMagnet?:boolean;onTogglePinMagnet?:(enabled:boolean)=>void;
  smartRouting?:boolean;onToggleSmartRouting?:(enabled:boolean)=>void;onAlignConnectedPair?:()=>void;onSimplifyRoutes?:()=>void;onAlignSeries?:()=>void;onDistributeSeries?:()=>void;onBuildParallelRails?:()=>void;onDistributeParallel?:()=>void;onOptimizeLayout?:()=>void;
  layoutPreview?:{plan:LayoutPreview;beforeSrc:string;afterSrc:string};onApplyLayoutPreview?:()=>void;onCancelLayoutPreview?:()=>void;
  onOpen?:()=>void;onOpenExample?:()=>void;onNew?:()=>void;onAddSheet?:()=>void;
  onPaperChange?:(paper:'A4'|'A3'|'A2')=>void;activePaper?:'A4'|'A3'|'A2';
  saveBusy?:boolean;onSaveAs?:()=>void;onExport?:(format:'svg'|'png300')=>void;
};

function NumericAxis({selected,axis,revision,send}:{
  selected:SelectedInstance;axis:'x'|'y';revision:string;send:(edit:InspectorProposal)=>void
}) {
  const current=selected.originUm[axis==='x'?0:1];
  const [draft,setDraft]=useState(()=>formatMillimetres(current));
  const [error,setError]=useState<string|null>(null);
  useEffect(()=>{setDraft(formatMillimetres(current));setError(null);},[current,selected.id]);
  function commit(){
    const value=parseMillimetres(draft);
    if(!value.ok){
      setError({EMPTY:'Укажите координату',INVALID_FORMAT:'Неверное десятичное число',PRECISION:'Точность 0,001 мм',OUT_OF_RANGE:'Координата вне диапазона'}[value.code]);
      return;
    }
    setError(null);setDraft(formatMillimetres(current));
    if(value.um!==current) send({kind:'propose-origin-axis',instanceId:selected.id,axis,um:value.um,baseRevision:revision});
  }
  return <TextInput size="xs" label={axis.toUpperCase()+', мм'} value={draft} error={error}
    onChange={e=>{setDraft(e.currentTarget.value);setError(null);}}
    onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur(); if(e.key==='Escape'){setDraft(formatMillimetres(current));setError(null);e.stopPropagation();}}}
    data-testid={'inspector-axis-'+axis}
    aria-label={'Координата '+axis.toUpperCase()+' в миллиметрах'}/>;
}

function Inspector({selected,revision,send,hostError}:{
  selected:SelectedInstance|null;revision:string;send:(edit:InspectorProposal)=>void;hostError?:string|null
}){
  const [refdes,setRefdes]=useState(selected?.refdes??'');
  const [valueDraft,setValueDraft]=useState(selected?.value??'');
  useEffect(()=>setRefdes(selected?.refdes??''),[selected?.id,selected?.refdes]);
  useEffect(()=>setValueDraft(selected?.value??''),[selected?.id,selected?.value]);
  if(!selected)return <Text size="sm" c="dimmed" p="md">Выберите элемент для просмотра свойств.</Text>;
  const refdesCommit=()=>{
    const v=refdes.trim();
    if(v&&v!==selected.refdes)send({kind:'propose-refdes',instanceId:selected.id,refdes:v,baseRevision:revision});
    setRefdes(selected.refdes);
  };
  const valueCommit=()=>{
    const v=valueDraft.trim();
    if(v!==selected.value && v.length<=128)send({kind:'propose-value',instanceId:selected.id,value:v,baseRevision:revision});
    setValueDraft(selected.value); // Host must confirm/deny revision; never pretend a commit succeeded.
  };
  return <Stack p="sm" gap="xs" data-testid="inspector">
    <Text size="xs" c="dimmed">ID: {selected.id}</Text>
    <TextInput size="xs" label="Позиционное обозначение" value={refdes}
      onChange={e=>setRefdes(e.currentTarget.value)} onBlur={refdesCommit}
      onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setRefdes(selected.refdes);e.stopPropagation();}}}/>
    <TextInput size="xs" label="Номинал" value={valueDraft} data-testid="inspector-nominal"
      maxLength={128} description="Изменение требует подтверждения доменной модели"
      onChange={e=>setValueDraft(e.currentTarget.value)} onBlur={valueCommit}
      onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setValueDraft(selected.value);e.stopPropagation();}}}/>
    {hostError&&<Text size="xs" c="red" role="alert" data-testid="inspector-host-error">{hostError}</Text>}
    <Group grow wrap="nowrap" gap="xs">
      <NumericAxis selected={selected} axis="x" revision={revision} send={send}/>
      <NumericAxis selected={selected} axis="y" revision={revision} send={send}/>
    </Group>
    <Text size="xs">Поворот: {selected.rotationDeg}°</Text>
    <Divider label="Физические выводы — только чтение"/>
    {selected.physicalPins.map(pin=><Group key={pin.number} justify="space-between">
      <Text size="xs">№ {pin.number}</Text><Text c="dimmed" size="xs">{pin.netName??'Без Net'}</Text>
    </Group>)}
  </Stack>;
}

function RightSplit({top,bottom,percent,onChange}:{
  top:ReactNode;bottom:ReactNode;percent:number;onChange:(p:number)=>void
}){
  const root=useRef<HTMLDivElement>(null);
  const drag=useRef<{y:number;start:number;height:number}|null>(null);
  const clamp=(v:number)=>Math.max(25,Math.min(75,v));
  return <div ref={root} className="gscad-right-dock"
    style={{gridTemplateRows:'minmax(80px,'+percent+'fr) 8px minmax(100px,'+(100-percent)+'fr)'}}>
    <section className="gscad-dock-section" aria-label="Структура проекта">{top}</section>
    <div className="gscad-vsplit" role="separator" tabIndex={0} aria-orientation="horizontal"
      aria-label="Изменить высоту дерева и инспектора" aria-valuemin={25} aria-valuemax={75}
      aria-valuenow={Math.round(percent)}
      onPointerDown={(e:ReactPointerEvent<HTMLDivElement>)=>{
        if(!root.current)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={y:e.clientY,start:percent,height:Math.max(1,root.current.clientHeight)};
      }}
      onPointerMove={(e:ReactPointerEvent<HTMLDivElement>)=>{
        if(!drag.current)return;
        const d=drag.current;onChange(clamp(d.start+(e.clientY-d.y)*100/d.height));
      }}
      onPointerUp={(e:ReactPointerEvent<HTMLDivElement>)=>{
        drag.current=null;e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={()=>{drag.current=null;}}
      onKeyDown={e=>{
        if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
        e.preventDefault();
        onChange(e.key==='Home'?25:e.key==='End'?75:clamp(percent+(e.key==='ArrowDown'?1:-1)*(e.shiftKey?10:5)));
      }}/>
    <section className="gscad-dock-section" aria-label="Свойства">{bottom}</section>
  </div>;
}

function ShellView(props:EditorShellProps & {scheme:'dark'|'light';setScheme:(v:'dark'|'light')=>void}){
  const [sizes,setSizes]=useLocalStorage<DockLayout>({key:DOCK_LAYOUT_KEY,defaultValue:{}});
  const [left,setLeft]=useState(()=>typeof window==='undefined'||window.innerWidth>=960);
  const [right,setRight]=useState(()=>typeof window==='undefined'||window.innerWidth>=960);
  const [topologyDialog,setTopologyDialog]=useState(false);
  const [propertiesOpen,setPropertiesOpen]=useState(false);
  const propertiesSeen=useRef(0);
  const [textValue,setTextValue]=useState(''),[textHeight,setTextHeight]=useState('3500'),[textError,setTextError]=useState(false);
  const [textX,setTextX]=useState(''),[textY,setTextY]=useState(''),[textRotation,setTextRotation]=useState('0');
  const catalogSearch=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(props.propertiesRequest&&props.propertiesRequest!==propertiesSeen.current){
      propertiesSeen.current=props.propertiesRequest;setPropertiesOpen(true);
    }
  },[props.propertiesRequest]);
  useEffect(()=>{if(!props.selected)setPropertiesOpen(false);},[props.selected?.id]);
  useEffect(()=>{if(props.textRequest){const r=props.textRequest;setTextValue(r.edit?.value??'');setTextHeight(String(r.edit?.height??3500));setTextRotation(String(r.edit?.rotation??0));setTextX(formatMillimetres(r.at[0]));setTextY(formatMillimetres(r.at[1]));setTextError(false);}},[props.textRequest]);
  const [aboutOpen,setAboutOpen]=useState(false);
  const [availableUpdate,setAvailableUpdate]=useState<string|null>(null);
  const [settings,setSettings]=useState(false),[exportDialog,setExportDialog]=useState(false);
  const [commandDialog,setCommandDialog]=useState(false),[diagnostics,setDiagnostics]=useState(false);
  const [diagnosticFilter,setDiagnosticFilter]=useState<'all'|'error'|'warning'|'info'>('all');
  const diagnosticCounts=props.diagnosticCounts??{error:props.diagnostics.filter(d=>d.severity==='error').length,warning:props.diagnostics.filter(d=>d.severity==='warning').length,info:props.diagnostics.filter(d=>d.severity==='info').length};
  const diagnosticItems=props.diagnostics.filter(d=>diagnosticFilter==='all'||d.severity===diagnosticFilter);
  const [query,setQuery]=useState(''),[commandQuery,setCommandQuery]=useState('');
  const [collapsedCategories,setCollapsedCategories]=useState<string[]>([]);
  const [format,setFormat]=useState<'svg'|'png300'>('svg');
  const [split,setSplit]=useState(()=>normalizeDockLayout(sizes).inspectorPercent??48);
  // Mantine useLocalStorage reads existing preferences in an effect; restore after hydration.
  useEffect(()=>{if(typeof sizes.inspectorPercent==='number')setSplit(Math.min(75,Math.max(25,sizes.inspectorPercent)));},[sizes.inspectorPercent]);
  const viewport=typeof window==='undefined'?1440:window.innerWidth;
  const persisted=normalizeDockLayout(sizes,viewport);
  const resize=useAppShellResize({
    navbar:{min:200,max:420,label:'Ширина библиотеки УГО'},
    aside:{min:260,max:460,label:'Ширина панели свойств'},
    initialSizes:{navbar:persisted.navbar,aside:persisted.aside},
    onResizeEnd:changed=>setSizes(normalizeDockLayout({...sizes,...changed,inspectorPercent:split},window.innerWidth))
  });
  function resetLayout(){resize.resetAll();setSizes({});setSplit(48);const wide=typeof window==='undefined'||window.innerWidth>=960;setLeft(wide);setRight(wide);}
  function changeSplit(p:number){setSplit(p);setSizes({...sizes,inspectorPercent:p});}
  const [transistorDialog,setTransistorDialog]=useState(false),[family,setFamily]=useState(''),[profileId,setProfileId]=useState('');
  const transistors=props.catalog.filter(x=>x.family);
  const families=[...new Set(transistors.map(x=>x.family!))];
  const choices=transistors.filter(x=>x.family===family);
  const chosen=choices.find(x=>x.id===profileId)??choices[0];
  const filtered=props.catalog.filter(x=>!x.family&&(x.name+' '+x.category+' '+x.id).toLocaleLowerCase('ru-RU').includes(query.toLocaleLowerCase('ru-RU')));
  const categories=[...new Set(filtered.map(s=>s.category))].map(name=>({name,items:filtered.filter(s=>s.category===name)}));
  useEffect(()=>{
    const onKey=(e:globalThis.KeyboardEvent)=>{
      const editable=!!(e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]');
      // The browser Save-as dialog would incorrectly capture an uncommitted inspector draft.
      if(editable&&(e.ctrlKey||e.metaKey)&&shortcutKey(e)==='s'){e.preventDefault();return;}
      const dialogOpen=aboutOpen||settings||exportDialog||commandDialog||transistorDialog||topologyDialog||propertiesOpen||!!props.textRequest||!!props.layoutPreview;

      const action=resolveShellShortcut(e,{editable,dialogOpen});
      if(!action)return;
      if(action==='save'&&!props.canSave || action==='undo'&&!props.canUndo || action==='redo'&&!props.canRedo)return;
      if(action==='copy'&&!props.onCopy || action==='paste'&&!props.onPaste)return;
      e.preventDefault();
      if(action==='palette')setCommandDialog(true);
      else if(action==='export')setExportDialog(true);
      else if(action==='save')props.onSave();
      else if(action==='undo')props.onUndo();
      else if(action==='redo')props.onRedo();
      else if(action==='copy')props.onCopy?.();
      else if(action==='paste')props.onPaste?.();
      else if(action==='saveAs')props.onSaveAs?.();
      else if(action==='newProject')props.onNew?.();
      else if(action==='openProject')props.onOpen?.();
      else if(action==='selectAll')props.onSelectAll?.();
      else if(action==='duplicate')props.onDuplicate?.();
      else if(action==='findCatalog'){setLeft(true);requestAnimationFrame(()=>catalogSearch.current?.focus());}
      else if(action==='properties'){if(props.selected)setPropertiesOpen(true);}
      else props.onToolChange(action);
    };
    // Junction cancellation belongs to the shell tool mode, before the canvas
    // controller consumes Escape as a local selection/draft cancellation.
    const cancelJunction=(e:globalThis.KeyboardEvent)=>{
      const target=e.target;
      const canvas=document.querySelector('[data-testid="gscad-signed-svg-canvas"]');
      const dialogOpen=aboutOpen||settings||exportDialog||commandDialog||topologyDialog||propertiesOpen||!!props.textRequest||!!props.layoutPreview;
      if(props.tool!=='junction'||e.key!=='Escape'||dialogOpen||e.defaultPrevented||e.isComposing||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
      if(!(target instanceof Node)||!canvas?.contains(target))return;
      e.preventDefault();e.stopPropagation();props.onToolChange('select');
    };
    window.addEventListener('keydown',cancelJunction,true);
    window.addEventListener('keydown',onKey);
    return()=>{window.removeEventListener('keydown',cancelJunction,true);window.removeEventListener('keydown',onKey);};
  },[props.tool,props.onToolChange,props.onSave,props.onUndo,props.onRedo,props.canSave,props.canUndo,props.canRedo,props.onCopy,props.onPaste,props.onSaveAs,props.onNew,props.onOpen,props.onSelectAll,props.onDuplicate,props.selected,props.textRequest,props.layoutPreview,settings,exportDialog,commandDialog,topologyDialog,propertiesOpen,aboutOpen]);
  const commands=[
    {label:'Сохранить',ok:props.canSave,run:props.onSave},
    {label:'Экспорт',ok:true,run:()=>setExportDialog(true)},
    {label:'Настройки',ok:true,run:()=>setSettings(true)},
    {label:'О программе',ok:true,run:()=>setAboutOpen(true)},
    {label:'Сбросить панели',ok:true,run:resetLayout}
  ].filter(a=>a.label.toLocaleLowerCase('ru-RU').includes(commandQuery.toLocaleLowerCase('ru-RU')));
  return <>
    <AppShell padding={0} header={{height:56}} footer={{height:30}}
      navbar={{width:256,breakpoint:'md',collapsed:{mobile:!left,desktop:!left}}}
      aside={{width:318,breakpoint:'md',collapsed:{mobile:!right,desktop:!right}}}
      resize={resize} transitionDuration={0}>
      <AppShell.Header className="gscad-header" data-testid="project-toolbar">
        <Group justify="space-between" h="100%" px="sm" gap="xs" wrap="nowrap">
          <Group className="gscad-header-nav" gap="xs" wrap="nowrap">
            <ActionIcon aria-label="Показать библиотеку УГО" variant="subtle" onClick={()=>setLeft(v=>!v)}><MenuIcon size={18}/></ActionIcon>
            <Text size="sm" fw={700} visibleFrom="lg" className="gscad-header-brand">GOST CAD</Text>
            <Menu position="bottom-start" transitionProps={{duration:0}}><Menu.Target><Button variant="subtle" size="compact-sm">Файл</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item data-testid="new-project" onClick={props.onNew} disabled={!props.onNew}>Новый проект A3</Menu.Item>
                <Menu.Item data-testid="open-starter-example" onClick={props.onOpenExample} disabled={!props.onOpenExample}>Открыть пример</Menu.Item>
                <Menu.Item data-testid="new-sheet" onClick={props.onAddSheet} disabled={!props.onAddSheet}>Добавить лист A3</Menu.Item>
                <Menu.Divider/>
                {(['A4','A3','A2'] as const).map(paper=><Menu.Item
                  key={paper} data-testid={'paper-format-'+paper}
                  disabled={!props.onPaperChange||props.activePaper===paper}
                  onClick={()=>props.onPaperChange?.(paper)}>
                  Лист {paper} — альбомный{props.activePaper===paper?' (текущий)':''}
                </Menu.Item>)}
                <Menu.Divider/>
                <Menu.Item onClick={props.onOpen} disabled={!props.onOpen}>Открыть…</Menu.Item>
                <Menu.Item onClick={props.onSave} disabled={!props.canSave}>Сохранить</Menu.Item>
                <Menu.Item data-testid="save-project-as" onClick={props.onSaveAs} disabled={!props.onSaveAs}>Сохранить как…</Menu.Item>
                <Menu.Item onClick={()=>setExportDialog(true)}>Экспорт…</Menu.Item>
              </Menu.Dropdown>
            </Menu>
            <Menu position="bottom-start" transitionProps={{duration:0}}><Menu.Target><Button variant="subtle" size="compact-sm">Правка</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item data-testid="duplicate-component" onClick={props.onDuplicate} disabled={!props.onDuplicate}>Дублировать выделенное · Ctrl+D</Menu.Item>
                <Menu.Item data-testid="copy-component" onClick={props.onCopy} disabled={!props.onCopy}>Копировать выделенное · Ctrl+C</Menu.Item>
                <Menu.Item data-testid="smart-routing" disabled={!props.onToggleSmartRouting} onClick={()=>props.onToggleSmartRouting?.(!props.smartRouting)}>Умная трассировка: {props.smartRouting?'вкл.':'выкл.'}</Menu.Item>
                <Menu.Item data-testid="pin-magnet" disabled={!props.onTogglePinMagnet} onClick={()=>props.onTogglePinMagnet?.(!props.pinMagnet)}>Привязка выводов: {props.pinMagnet?'вкл.':'выкл.'}</Menu.Item>
                <Menu.Item data-testid="align-connected-pair" disabled={!props.onAlignConnectedPair} onClick={props.onAlignConnectedPair}>Выровнять соединённые выводы</Menu.Item>
                <Menu.Item data-testid="align-series" disabled={!props.onAlignSeries} onClick={props.onAlignSeries}>Выровнять цепочку УГО</Menu.Item>
                <Menu.Item data-testid="distribute-series" disabled={!props.onDistributeSeries} onClick={props.onDistributeSeries}>Равные промежутки цепочки</Menu.Item>
                <Menu.Item data-testid="parallel-rails" disabled={!props.onBuildParallelRails} onClick={props.onBuildParallelRails}>Построить параллельные магистрали</Menu.Item>
                <Menu.Item data-testid="distribute-parallel" disabled={!props.onDistributeParallel} onClick={props.onDistributeParallel}>Выровнять параллельные ветви</Menu.Item>
                <Menu.Item data-testid="topology-inventory" disabled={!props.topology} onClick={()=>setTopologyDialog(true)}>Анализ электрической структуры</Menu.Item>
                <Menu.Item data-testid="optimize-layout" disabled={!props.onOptimizeLayout} onClick={props.onOptimizeLayout}>Оптимизировать компоновку{(props.groupSelectionIds?.length??0)>1?' выделения':' листа'}</Menu.Item>
                <Menu.Item data-testid="simplify-routes" disabled={!props.onSimplifyRoutes} onClick={props.onSimplifyRoutes}>Упростить проводники{(props.groupSelectionIds?.length??0)>1?' выделения':' листа'}</Menu.Item>
                <Menu.Divider/>
                <Menu.Item data-testid="paste-component" onClick={props.onPaste} disabled={!props.onPaste}>Вставить независимую копию · Ctrl+V</Menu.Item>
              </Menu.Dropdown>
            </Menu>
            <Menu position="bottom-start" transitionProps={{duration:0}}><Menu.Target><Button variant="subtle" size="compact-sm" data-testid="help-menu">Справка{availableUpdate&&<Badge size="xs" color="blue" ml={4} data-testid="update-available-badge" title={`Доступна версия ${availableUpdate}`}>1</Badge>}</Button></Menu.Target>
              <Menu.Dropdown><Menu.Item data-testid="open-about" onClick={()=>setAboutOpen(true)}>О программе и обновления</Menu.Item><Menu.Item data-testid="developer-credits" onClick={()=>setAboutOpen(true)}>Разработано Tridgi · GitHub и Boosty</Menu.Item></Menu.Dropdown>
            </Menu>
            <Text size="sm" fw={600} truncate className="gscad-project-label" title={props.projectName}>{props.projectName}</Text>
            {props.dirty&&<Badge size="xs" color="yellow">Не сохранено</Badge>}
          </Group>
          <Group className="gscad-header-actions" gap={4} wrap="nowrap">
            <ActionIcon aria-label="Отменить" variant="subtle" disabled={!props.canUndo} onClick={props.onUndo}><Undo2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Повторить" variant="subtle" disabled={!props.canRedo} onClick={props.onRedo}><Redo2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Сохранить" aria-busy={props.saveBusy??false} data-testid="save-project" variant="subtle" disabled={!props.canSave} onClick={props.onSave}><Save size={17}/></ActionIcon>
            <ActionIcon aria-label="Команды Ctrl+K" variant="subtle" onClick={()=>setCommandDialog(true)}><Search size={17}/></ActionIcon>
            <ActionIcon aria-label="Настройки" variant="subtle" onClick={()=>setSettings(true)}><Settings2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Переключить тему" data-testid="toggle-theme" variant="subtle" onClick={()=>props.setScheme(props.scheme==='dark'?'light':'dark')}>{props.scheme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</ActionIcon>
            <ActionIcon aria-label="Показать инспектор" variant="subtle" onClick={()=>setRight(v=>!v)}><FolderTree size={17}/></ActionIcon>
            <Button aria-label="Экспорт" title="Экспорт" className="gscad-header-export" leftSection={<FileDown size={15}/>} size="compact-sm" onClick={()=>setExportDialog(true)}><span>Экспорт</span></Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar className="gscad-dock">
        <Stack gap="xs" p="sm" h="100%" style={{minHeight:0}}>
          <Text size="sm" fw={600}>Библиотека УГО · {props.catalog.length-transistors.length}</Text>
          {!!props.catalogMissingCount&&<Button size="compact-xs" variant="light" data-testid="upgrade-catalog" onClick={props.onCatalogUpgrade}>Добавить УГО (+{props.catalogMissingCount})</Button>}
          {transistors.length>0&&<Button size="xs" variant="light" data-testid="transistor-configure"
            onClick={()=>{setFamily(families[0]);setProfileId('');setTransistorDialog(true);}}>
            Настроить транзистор ({transistors.length})
          </Button>}
          <TextInput ref={catalogSearch} size="xs" aria-label="Поиск УГО" leftSection={<Search size={14}/>}
            placeholder="Поиск по каталогу" value={query} onChange={e=>setQuery(e.currentTarget.value)} data-testid="catalog-search"/>
          <ScrollArea className="gscad-catalog-scroll" type="auto" offsetScrollbars scrollbarSize={9} style={{flex:1,minHeight:0}}><Stack gap={6}>
            {categories.map(category=><section key={category.name} className="gscad-catalog-category">
              <button type="button" className="gscad-category-heading" aria-expanded={!!query||!collapsedCategories.includes(category.name)}
                onClick={()=>setCollapsedCategories(old=>old.includes(category.name)?old.filter(n=>n!==category.name):[...old,category.name])}>
                <span>{query||!collapsedCategories.includes(category.name)?'▾':'▸'} {category.name}</span><small>{category.items.length}</small>
              </button>
              {(query||!collapsedCategories.includes(category.name))&&<Stack gap={3}>
            {category.items.map(s=><Button key={s.id} size="compact-lg" variant="subtle" className="gscad-catalog-item" data-testid={'catalog-item-'+s.id}
              aria-label={'Выбрать УГО '+s.name+', '+s.approval} title={s.name+' · '+s.id} onClick={()=>props.onPlaceSymbol(s.id)}>
              <span className="gscad-symbol-preview" aria-hidden="true">{s.thumbnail??'Нет эскиза'}</span>
              <span className="gscad-symbol-info"><span>{s.name}</span><small>{s.approval==='draft'?'Черновое УГО':s.approval==='approved'?'Проверено':'Заблокировано'}</small></span>
            </Button>)}
            </Stack>}
            </section>)}
            {filtered.length===0&&<Text size="sm" c="dimmed">Совпадений нет</Text>}
          </Stack></ScrollArea>
        </Stack>
      </AppShell.Navbar>
      <AppShell.Main className="gscad-center"><div className="gscad-center-inner">
        <Tabs value={props.activeSheetId} onChange={id=>{if(id)props.onSelectSheet(id);}} keepMounted={false} className="gscad-sheet-tabs">
          <Tabs.List>{props.sheets.map(s=><Tabs.Tab key={s.id} value={s.id}>{s.title}</Tabs.Tab>)}</Tabs.List>
        </Tabs>
        <div className="gscad-canvas-slot" data-testid="gscad-canvas-slot" role="region" aria-label="Область схемы">
          {props.canvas??<Text size="sm" c="dimmed">CAD-холст не подключён</Text>}
        </div>
        <Group className="gscad-toolbar" px="sm" gap={4} wrap="nowrap">
          {([
            ['select',MousePointer2,'Выбор V'],['wire',Cable,'Провод W'],
            ['text',TypeIcon,'Текст T'],['pan',Hand,'Панорама H'],
            ['junction',CircleDot,'Явный узел J']
          ] as const).map(([mode,Icon,label])=>
            <Tooltip key={mode} label={label}><ActionIcon size="lg" variant={props.tool===mode?'filled':'subtle'}
              aria-label={label} data-testid={'tool-'+mode} aria-pressed={props.tool===mode} onClick={()=>{props.onToolChange(mode);document.querySelector<SVGElement>('[data-testid="gscad-signed-svg-canvas"]')?.focus();}}>
              <Icon size={18}/></ActionIcon></Tooltip>)}
          <Divider orientation="vertical"/>
          <Tooltip label="Показать сетку"><ActionIcon size="lg" aria-label="Показать сетку" data-testid="toggle-grid-visible" aria-pressed={props.gridVisible}
            variant={props.gridVisible?'light':'subtle'} onClick={()=>props.onToggleGrid(!props.gridVisible)}>
            <Grid3X3 size={18}/></ActionIcon></Tooltip>
          <Tooltip label="Привязка"><ActionIcon size="lg" aria-label="Привязка к сетке" data-testid="toggle-grid-snap" aria-pressed={props.snapEnabled}
            variant={props.snapEnabled?'light':'subtle'} onClick={()=>props.onToggleSnap(!props.snapEnabled)}>
            <Magnet size={18}/></ActionIcon></Tooltip>
          <div className="gscad-toolbar-spacer"/>
          <Button size="compact-sm" variant="subtle" leftSection={<AlertTriangle size={15}/>} aria-expanded={diagnostics}
            aria-controls={diagnostics?'gscad-diagnostics-panel':undefined} title="Проверка цепей и оформления"
            onClick={()=>setDiagnostics(v=>!v)}>ERC/DRC · {!props.diagnosticScope?'Проверка недоступна':props.diagnosticScope.incomplete?'Неполная проверка':diagnosticCounts.error+diagnosticCounts.warning===0?'Без замечаний':'Ошибки: '+diagnosticCounts.error+' · Предупр.: '+diagnosticCounts.warning}</Button>
        </Group>
        {props.tool==='junction'&&<Text size="xs" px="sm" py={4} role="status" data-testid="junction-tool-hint">Явный узел: щёлкните по пересечению проводников одной цепи. Esc — отмена режима.</Text>}
        {diagnostics&&<section className="gscad-diagnostics" aria-label="Проверка схемы" id="gscad-diagnostics-panel" data-testid="diagnostics-panel">
          <ScrollArea h={160}>
            <Stack gap={6} p="xs">
              <Text fw={600} size="sm">Проверка активного листа</Text>
              <Text size="sm" role="status" data-testid="diagnostic-summary">
                {!props.diagnosticScope?'Проверка недоступна.':props.diagnosticScope.incomplete?'Проверка выполнена не полностью.':
                  diagnosticCounts.error+diagnosticCounts.warning===0?'Активные правила не нашли ошибок или предупреждений.':
                  `Ошибки: ${diagnosticCounts.error} · Предупреждения: ${diagnosticCounts.warning}`}
              </Text>
              {props.diagnosticScope?.incomplete&&<Text size="xs">Часть геометрии не проверена. Найдено: ошибок {diagnosticCounts.error}, предупреждений {diagnosticCounts.warning}.</Text>}
              {!!props.diagnosticScope?.omitted&&<Text size="xs">Не показано сообщений: {props.diagnosticScope.omitted}. Счётчики учитывают их.</Text>}
              <Group gap={4} role="group" aria-label="Фильтр результатов">
                {(['all','error','warning','info'] as const).map(f=><Button key={f} size="compact-xs"
                  variant={diagnosticFilter===f?'filled':'subtle'} data-testid={'diagnostic-filter-'+f}
                  aria-pressed={diagnosticFilter===f} onClick={()=>setDiagnosticFilter(f)}>
                  {f==='all'?'Все':(f==='error'?'Ошибки':f==='warning'?'Предупреждения':'Сведения')+' ('+diagnosticCounts[f]+')'}
                </Button>)}
              </Group>
              {diagnosticItems.length===0?
                (diagnosticFilter!=='all'&&<Text size="sm">Нет сообщений в выбранном фильтре.</Text>):
                diagnosticItems.map(d=><Group key={d.id} gap={4} py={4} wrap="wrap" align="start" data-diagnostic-code={d.code??d.id} data-severity={d.severity}>
                  <Stack gap={3} style={{flex:'1 1 240px',minWidth:0}}>
                    <Text size="xs" fw={600}>{diagnosticLabels[d.severity]}{d.code?.startsWith('ERC_')?' · Электрические цепи':d.code?.startsWith('DRC_')?' · Оформление схемы':''}</Text>
                    <Text size="sm">{d.message}</Text>
                    {d.code&&diagnosticHints[d.code]&&<Text size="xs" c="dimmed">{diagnosticHints[d.code]}</Text>}
                    {d.code&&<details><summary>Код проверки</summary><code>{d.code}</code></details>}
                  </Stack>
                  {d.instanceId&&<Button size="compact-xs" variant="subtle" onClick={()=>props.onSelectTreeItem(d.instanceId!)}>Выбрать УГО</Button>}
                </Group>)}
              <Text size="xs" c="dimmed">Проверяются только доступные правила; результат не подтверждает соответствие ГОСТ.</Text>
              {!!props.lastOperation&&<Text size="xs" data-testid="diagnostic-last-operation">Последнее действие: {props.lastOperation}</Text>}
            </Stack>
          </ScrollArea>
        </section>}
      </div></AppShell.Main>
      <AppShell.Aside className="gscad-dock">
        <RightSplit percent={split} onChange={changeSplit}
          top={<><Text size="sm" fw={600} p="sm">Структура проекта</Text>
            <ScrollArea h="calc(100% - 44px)">{props.tree.map(n=><NavLink key={n.id} label={n.label} data-testid={'tree-item-'+n.id}
              pl={12+(n.indent??0)*16} active={n.kind==='instance'&&(n.id===props.selected?.id||props.groupSelectionIds?.includes(n.id))} onClick={()=>props.onSelectTreeItem(n.id)}
              leftSection={<FolderTree size={14}/>} />)}</ScrollArea></>}
          bottom={<><Text fw={600} size="sm" p="sm">Свойства</Text>
            <ScrollArea h="calc(100% - 44px)">{(props.groupSelectionIds?.length??0)>1?<Text size="sm" p="sm" data-testid="group-selection-summary">Выбрано УГО: {props.groupSelectionIds?.length}. Групповое изменение свойств пока недоступно.{props.onAlignConnectedPair&&<Button fullWidth size="xs" mt="xs" data-testid="align-connected-pair-inspector" onClick={props.onAlignConnectedPair}>Выровнять выводы</Button>}{props.onAlignSeries&&<Button fullWidth size="xs" mt="xs" data-testid="align-series-inspector" onClick={props.onAlignSeries}>Выровнять цепочку</Button>}</Text>:<Inspector selected={propertiesOpen?null:props.selected}
              revision={props.baseRevision} send={props.onInspectorProposal} hostError={props.inspectorError}/>}</ScrollArea></>}/>
      </AppShell.Aside>
      <AppShell.Footer className="gscad-status" data-testid="status-bar">
        <Group justify="space-between" h="100%" px="xs" gap="xs" wrap="nowrap">
          <Text size="xs">{props.cursorUm?'X '+formatMillimetres(props.cursorUm[0])+' / Y '+formatMillimetres(props.cursorUm[1])+' мм':'XY —'}</Text>
          {props.clipboardSummary&&<Text size="xs" truncate title={props.clipboardSummary} data-testid="clipboard-summary" role="status">{props.clipboardSummary}</Text>}
          <Group gap="xs" wrap="nowrap">
            <Menu position="top-end" withinPortal>
              <Menu.Target><Button size="compact-xs" variant="subtle" aria-label="Масштаб">{props.zoomPercent??100}%</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item data-testid="fit-page" onClick={props.onFitPage}
                  disabled={!props.onFitPage}>Вписать лист и содержимое</Menu.Item>
                <Menu.Divider/>
                {([50,100,200] as const).map(pct=><Menu.Item key={pct}
                  onClick={()=>props.onZoomPercent?.(pct)}>{pct}%</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>
            <Text size="xs">Сетка: {props.gridVisible?'вкл.':'выкл.'}</Text><Text size="xs">Привязка: {props.snapEnabled?'вкл.':'выкл.'}</Text>
            <Text size="xs">{props.dirty?'Не сохранено':'Сохранено'}</Text>
          </Group>
        </Group>
      </AppShell.Footer>
    </AppShell>
    <AboutDialog opened={aboutOpen} onClose={()=>setAboutOpen(false)} onAvailable={setAvailableUpdate} canInstallUpdate={props.canInstallUpdate}/>
    <Modal opened={propertiesOpen&&!!props.selected} onClose={()=>setPropertiesOpen(false)}
      title={'Свойства элемента '+(props.selected?.refdes??'')} centered size="md">
      <Inspector selected={props.selected} revision={props.baseRevision} send={props.onInspectorProposal} hostError={props.inspectorError}/>
      <Group justify="flex-end" mt="sm"><Button onClick={()=>setPropertiesOpen(false)}>Закрыть</Button></Group>
    </Modal>
    <Modal opened={!!props.textRequest} onClose={()=>props.onCancelText?.()} title={props.textRequest?.edit?"Свойства надписи":"Добавить надпись"} centered size="md">
      <Stack gap="sm">
        <TextInput autoFocus label="Текст" data-testid="sheet-text-input" maxLength={128} value={textValue}
          onChange={e=>{setTextValue(e.currentTarget.value);setTextError(false);}}/>
        <Text size="xs" c="dimmed">Высота букв, мм</Text>
        <SegmentedControl fullWidth value={textHeight} onChange={setTextHeight} data={['2500','3500','5000','7000','10000'].map(v=>({value:v,label:String(Number(v)/1000).replace('.',',')}))}/>
        {props.textRequest?.edit&&<>
          <Group grow>
            <TextInput label="X, мм" data-testid="sheet-text-x" value={textX} onChange={e=>{setTextX(e.currentTarget.value);setTextError(false);}}/>
            <TextInput label="Y, мм" data-testid="sheet-text-y" value={textY} onChange={e=>{setTextY(e.currentTarget.value);setTextError(false);}}/>
          </Group>
          <Text size="xs" c="dimmed">Поворот, градусы</Text>
          <SegmentedControl fullWidth value={textRotation} onChange={setTextRotation} data={['0','90','180','270']}/>
        </>}
        <Text size="xs" c="dimmed">OpenGost Type A при наличии; нормативный шрифт пока не подтверждён.</Text>
        {textError&&<Text size="xs" c="red">Не удалось изменить надпись. Проверьте текст, положение, границы листа и актуальность проекта.</Text>}
        <Group justify="flex-end">
          {props.textRequest?.edit&&<Button color="red" variant="subtle" data-testid="delete-sheet-text" onClick={()=>{if(window.confirm('Удалить надпись? Действие можно отменить.'))setTextError(props.onDeleteText?.()!==true);}}>Удалить</Button>}
          <Button variant="default" onClick={()=>props.onCancelText?.()}>Отмена</Button>
          <Button data-testid="add-sheet-text" disabled={!textValue.trim()} onClick={()=>{
            const x=parseMillimetres(textX),y=parseMillimetres(textY);
            if(!x.ok||!y.ok){setTextError(true);return;}
            setTextError(props.onAddText?.(textValue,Number(textHeight),[x.um,y.um],Number(textRotation) as 0|90|180|270)!==true);
          }}>{props.textRequest?.edit?'Применить':'Добавить'}</Button></Group>
      </Stack>
    </Modal>
    <Modal opened={!!props.layoutPreview} onClose={()=>props.onCancelLayoutPreview?.()} title={props.layoutPreview?.plan.spacing?"Выравнивание проводников — предварительный просмотр":"Оптимизация компоновки — предварительный просмотр"} centered size="xl">
      {props.layoutPreview&&<Stack gap="sm" data-testid="layout-preview-dialog">
        <Group grow align="start" wrap="wrap">
          {([{title:'Исходная схема',src:props.layoutPreview.beforeSrc,testId:'layout-before'},
             {title:'Предлагаемая схема',src:props.layoutPreview.afterSrc,testId:'layout-after'}]).map(item=>
            <Stack key={item.testId} gap={4} style={{minWidth:220}}>
              <Text fw={600} size="sm">{item.title}</Text>
              <img data-testid={item.testId} src={item.src} alt={item.title}
                style={{width:'100%',height:230,objectFit:'contain',background:'white',border:'1px solid var(--mantine-color-default-border)',borderRadius:4}}/>
            </Stack>)}
        </Group>
        <Text size="xs" c="dimmed">Одинаковый масштаб и границы для обеих схем. Это геометрический предпросмотр, не утверждённый чертёж.</Text>
        <Group grow wrap="wrap">
          <Stack gap={2}><Text size="xs" c="dimmed">Изгибы</Text><Text fw={600} data-testid="layout-bends">{props.layoutPreview.plan.before.bends} → {props.layoutPreview.plan.after.bends}</Text></Stack>
          <Stack gap={2}><Text size="xs" c="dimmed">Длина, мм</Text><Text fw={600} data-testid="layout-length">{(props.layoutPreview.plan.before.lengthUm/1000).toFixed(3)} → {(props.layoutPreview.plan.after.lengthUm/1000).toFixed(3)}</Text></Stack>
          <Stack gap={2}><Text size="xs" c="dimmed">Пересечения</Text><Text fw={600}>{props.layoutPreview.plan.before.crossings} → {props.layoutPreview.plan.after.crossings}</Text></Stack>
        </Group>
        <Text size="sm">Операции: {props.layoutPreview.plan.operations.join('; ')}</Text>
        <Text size="xs" c="dimmed">Вариантов проверено: {props.layoutPreview.plan.attempted}; отклонено: {props.layoutPreview.plan.rejected}.{props.layoutPreview.plan.limited?' Поиск ограничен.':''}</Text>
        <Text size="sm" c="dimmed">Состав электрических цепей сохраняется. Изменённые маршруты требуют инженерной проверки.</Text>
        <Group justify="flex-end">
          <Button variant="default" data-testid="layout-cancel" onClick={props.onCancelLayoutPreview}>Отмена</Button>
          <Button data-testid="layout-apply" onClick={props.onApplyLayoutPreview}>Применить</Button>
        </Group>
      </Stack>}
    </Modal>
    <Modal opened={topologyDialog} onClose={()=>setTopologyDialog(false)} title="Электрическая структура листа" size="xl" centered>
      {props.topology&&<ScrollArea.Autosize mah="65vh" data-testid="topology-report">
        <Stack gap="sm">
          <Text size="sm">УГО: {props.topology.components}; объявленных цепей: {props.topology.nets}.</Text>
          <Text size="xs" c="dimmed">Только объявленные физические выводы и Net. Названия цепей не доказывают их назначение. Общая цепь не обязательно является шиной питания.</Text>
          {props.topology.hubs.map(h=><Stack key={h.id} gap={4}>
            <Group justify="space-between"><Text fw={600}>{h.refdes} — {h.pins.length} выводов, {h.netCount} цепей</Text>
              <Button size="xs" variant="light" onClick={()=>{props.onSelectTreeItem(h.id);setTopologyDialog(false)}}>Выбрать УГО</Button></Group>
            <Text size="xs">Связанные УГО: {h.neighbors.join(', ')||'нет'}</Text>
            <div style={{display:'grid',gridTemplateColumns:'60px 100px 1fr',gap:4}}>
              <Text size="xs" fw={600}>Вывод</Text><Text size="xs" fw={600}>Тип</Text><Text size="xs" fw={600}>Цепь / связанные УГО</Text>
              {h.pins.map(p=><div key={p.number} style={{display:'contents'}}>
                <Text size="xs">{p.number}</Text><Text size="xs">{p.type}</Text>
                <Text size="xs">{p.net??'—'}{p.neighbors.length?' · '+p.neighbors.join(', '):''}</Text>
              </div>)}
            </div>
            <Divider/>
          </Stack>)}
          {props.onRouteInitialNet&&props.topology.unrouted.length>0&&<>
            <Text fw={600} size="sm">Неразведённые цепи</Text>
            {props.onPrepareInitialRouting&&<Button size="xs" variant="light" data-testid="prepare-initial-routing"
              onClick={()=>{setTopologyDialog(false);props.onPrepareInitialRouting?.()}}>Освободить выходы выводов у полей</Button>}
            {props.onPreviewFunctionalRouting&&props.topology.unrouted.length<=16&&<Button size="xs" data-testid="preview-functional-routing"
              onClick={()=>{setTopologyDialog(false);props.onPreviewFunctionalRouting?.()}}>Компоновка и совместная трассировка</Button>}
            {props.onPreviewFunctionalRouting&&props.topology.unrouted.length<=16&&<Button size="xs" variant="outline" data-testid="preview-functional-alternatives"
              onClick={()=>{setTopologyDialog(false);props.onPreviewFunctionalRouting?.(true)}}>Сравнить варианты компоновки</Button>}
            {props.onPreviewHubPlacement&&<Button size="xs" variant="light" data-testid="preview-hub-placement"
              onClick={()=>{setTopologyDialog(false);props.onPreviewHubPlacement?.()}}>Приблизить двухвыводные элементы к выводам микросхем</Button>}
            {props.onPreviewInitialBatch&&props.topology.unrouted.length>1&&props.topology.unrouted.length<=16&&
              <Button size="xs" variant="light" data-testid="preview-initial-batch"
                onClick={()=>{setTopologyDialog(false);props.onPreviewInitialBatch?.(props.topology!.unrouted.map(n=>n.id))}}>
                Проверить совместную разводку ({props.topology.unrouted.length} цепей)
              </Button>}
            {props.onPreviewInitialBatch&&props.topology.unrouted.length>1&&props.topology.unrouted.length<=16&&
              <Button size="xs" variant="light" data-testid="preview-initial-controlled"
                onClick={()=>{setTopologyDialog(false);props.onPreviewInitialBatch?.(props.topology!.unrouted.map(n=>n.id),true)}}>
                Совместная разводка с защитой выводов и X-пересечениями
              </Button>}
            {props.onRouteInitialBatch&&props.topology.unrouted.length>1&&
              <Button size="xs" data-testid="route-initial-batch"
                onClick={()=>{setTopologyDialog(false);props.onRouteInitialBatch?.(props.topology!.unrouted.slice(0,8).map(n=>n.id))}}>
                {props.topology.unrouted.length>8?'Развести первые 8 цепей':'Развести все '+props.topology.unrouted.length+' цепей'}
              </Button>}
            {props.topology.unrouted.map(n=><Group key={n.id} justify="space-between">
              <Text size="sm">{n.name} — {n.pins} выводов</Text>
              <Button size="xs" variant="light" data-testid={'net-initial-'+n.id} onClick={()=>{setTopologyDialog(false);props.onRouteInitialNet?.(n.id)}}>Развести цепь</Button>
            </Group>)}
            <Divider/>
          </>}
          {props.onPreviewRouteRefinement&&<Group gap={4}>
            <Button size="xs" variant="light" data-testid="preview-route-refinement"
              onClick={()=>{setTopologyDialog(false);props.onPreviewRouteRefinement?.()}}>Упростить построенные маршруты</Button>
            <Button size="xs" variant="outline" data-testid="preview-route-refinement-extended"
              onClick={()=>{setTopologyDialog(false);props.onPreviewRouteRefinement?.(true)}}>Расширенный поиск маршрутов</Button>
          </Group>}
          {props.onPreviewDetourRefinement&&<Button size="xs" variant="light" data-testid="preview-detour-refinement"
            onClick={()=>{setTopologyDialog(false);props.onPreviewDetourRefinement?.()}}>Устранить локальные обходы</Button>}
          {props.onPreviewDetourRefinement&&<Button size="xs" variant="outline" data-testid="preview-crossing-refinement"
            onClick={()=>{setTopologyDialog(false);props.onPreviewDetourRefinement?.(true)}}>Сократить пересечения проводников</Button>}
          {props.onPreviewDetourRefinement&&<Button size="xs" variant="outline" data-testid="preview-parallel-spacing"
            onClick={()=>{setTopologyDialog(false);props.onPreviewDetourRefinement?.(false,true)}}>Выровнять шаг параллельных проводников</Button>}
          {props.onPreviewRailRefinement&&<Button size="xs" variant="light" data-testid="preview-rail-refinement"
            onClick={()=>{setTopologyDialog(false);props.onPreviewRailRefinement?.()}}>Оптимизировать общие магистрали</Button>}
          <Text fw={600} size="sm">Общие цепи (не менее 3 УГО на листе)</Text>
          {props.topology.shared.map(n=><Stack key={n.id} gap={2}>
            <Group justify="space-between"><Text size="sm">{n.name} — {n.pins} выводов, {n.devices} УГО</Text>
              {props.onBuildNetRail&&<Button size="xs" variant="light" data-testid={'net-rail-'+n.id} disabled={n.externalDevices>0||n.pins>32} onClick={()=>{setTopologyDialog(false);props.onBuildNetRail?.(n.id)}}>Построить магистраль</Button>}
              {props.onBuildNetTree&&<Button size="xs" variant="light" data-testid={'net-tree-'+n.id} disabled={n.externalDevices>0||n.pins>32} onClick={()=>{setTopologyDialog(false);props.onBuildNetTree?.(n.id)}}>Построить дерево</Button>}</Group>
            <Text size="xs" c="dimmed">{n.powerEvidence.length?'Типы power_input/power_output: '+n.powerEvidence.map(p=>p.refdes+'.'+p.pin).join(', '):'Нет явных типов выводов питания в каталоге.'}{n.externalDevices?' Вне листа: '+n.externalDevices:''}</Text>
          </Stack>)}
        </Stack>
      </ScrollArea.Autosize>}
    </Modal>
    <Modal opened={settings} onClose={()=>setSettings(false)} title="Настройки интерфейса" centered>
      <Stack><SegmentedControl value={props.scheme} onChange={v=>props.setScheme(v as 'dark'|'light')}
        data={[{label:'Тёмная',value:'dark'},{label:'Светлая',value:'light'}]} fullWidth/>
        <Switch label="Показывать сетку" checked={props.gridVisible}
          onChange={e=>props.onToggleGrid(e.currentTarget.checked)}/>
        <Switch label="Привязка к сетке" checked={props.snapEnabled}
          onChange={e=>props.onToggleSnap(e.currentTarget.checked)}/>
        <Button variant="light" onClick={resetLayout}>Сбросить панели</Button>
      </Stack>
    </Modal>
    <Modal opened={exportDialog} onClose={()=>setExportDialog(false)} title="Экспорт схемы" centered>
      <Stack><SegmentedControl fullWidth value={format} onChange={v=>setFormat(v as 'svg'|'png300')}
        data={[{label:'SVG',value:'svg'},{label:'PNG 300 DPI',value:'png300'}]}/>
        {!props.exportReady&&<Text size="sm" c="dimmed">Канонический экспорт не подтверждён.</Text>}
        <Button disabled={!props.exportReady||!props.onExport}
          onClick={()=>{props.onExport?.(format);setExportDialog(false);}}>Экспортировать</Button>
      </Stack>
    </Modal>
    <Modal opened={transistorDialog} onClose={()=>setTransistorDialog(false)} title="Настройка транзистора" centered>
      <Stack gap="sm">
        <label>Семейство
          <select aria-label="Семейство транзистора" value={family} onChange={e=>{setFamily(e.currentTarget.value);setProfileId('');}}>
            {families.map(f=><option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label>Конфигурация выводов и корпуса
          <select aria-label="Конфигурация транзистора" value={chosen?.id??''} onChange={e=>setProfileId(e.currentTarget.value)}>
            {choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {chosen&&<div style={{width:160,height:160,margin:'auto'}}>{chosen.thumbnail}</div>}
        <Text size="xs" c="dimmed">Обозначения ещё не прошли нормативную проверку.</Text>
        <Button disabled={!chosen} data-testid="transistor-place" onClick={()=>{if(chosen){setTransistorDialog(false);props.onPlaceSymbol(chosen.id);}}}>Разместить на листе</Button>
      </Stack>
    </Modal>
    <Modal opened={commandDialog} onClose={()=>setCommandDialog(false)} title="Команды" centered data-testid="command-palette">
      <TextInput value={commandQuery} onChange={e=>setCommandQuery(e.currentTarget.value)}
        placeholder="Поиск команды" aria-label="Поиск команды" autoFocus/>
      <Stack gap={4} mt="sm">{commands.map(a=><Button key={a.label} variant="subtle" justify="flex-start"
        disabled={!a.ok} onClick={()=>{setCommandDialog(false);a.run();}}>{a.label}</Button>)}</Stack>
    </Modal>
  </>;
}

const shellTheme={components:{Modal:Modal.extend({defaultProps:{closeButtonProps:{'aria-label':'Закрыть окно'}}})}};

export function EditorShell(props:EditorShellProps){
  const [stored,setStored]=useLocalStorage<'dark'|'light'>({key:'gscad:ui:theme:v1',defaultValue:'dark'});
  const scheme=stored==='light'?'light':'dark';
  return <MantineProvider forceColorScheme={scheme} theme={shellTheme}>
    <div className="gscad-app" data-testid="editor-root">
      <ShellView {...props} scheme={scheme} setScheme={setStored}/>
    </div>
  </MantineProvider>;
}
