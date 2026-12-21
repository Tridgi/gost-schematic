import {Ribbon} from './Ribbon';
import {usePalette,ThemeChoices,type Palette} from '../theme/Palette';
import { useEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ActionIcon, AppShell, Badge, Button, Divider, Group, MantineProvider, Menu,
  Modal, NavLink, ScrollArea, SegmentedControl, Stack, Switch, Tabs,
  Text, TextInput, Tooltip, useAppShellResize
} from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import {
  FilterX, History, Info, AlertTriangle, Cable, FileDown, FolderTree, Grid3X3, Hand,
  Magnet, Menu as MenuIcon, MousePointer2, Save, Search, Settings2,
  Undo2, Redo2, Type as TypeIcon, Moon, Sun, CircleDot, X
} from 'lucide-react';
import { normalizeDockLayout, DOCK_LAYOUT_KEY, type DockLayout } from '../theme/layout';
import { formatMillimetres, parseMillimetres } from './inspector-units';
import { resolveShellShortcut, shortcutKey } from './shortcuts';
import '../theme/design-tokens.css';
import './catalog.css';

export type ToolMode = 'select' | 'wire' | 'text' | 'pan' | 'junction' | 'place';
export type CatalogSymbol = {
  id: string; name: string; category: string; approval: 'draft' | 'approved' | 'blocked';
  group?:string; keywords?:string; refs?:string[]; pinCount?:number;
  /** Trusted SVG ReactNode from canonical catalogue renderer; no icon-based UGO substitution. */
  thumbnail: ReactNode;
};
export type TreeItem = { id: string; label: string; kind: 'sheet' | 'instance' | 'net' | 'wire' | 'graphic'; indent?: number };
export type SelectedInstance = {
  id: string; refdes: string; value: string; originUm: readonly [number,number];
  rotationDeg: 0|90|180|270; physicalPins: readonly { number:string; netName:string|null }[];
};
export type DiagnosticItem = {id:string; severity:'error'|'warning'|'info'; message:string};
export type InspectorProposal =
  | {kind:'propose-origin-axis';instanceId:string;axis:'x'|'y';um:number;baseRevision:string}
  | {kind:'propose-refdes';instanceId:string;refdes:string;baseRevision:string}
  | {kind:'propose-value';instanceId:string;value:string;baseRevision:string};

/** The host owns all electrical topology, source PinRefs, command validation and actual persistence. */
export type EditorShellProps = {
  fontType:'A'|'B';onFontType:(type:'A'|'B')=>void;
  onRotate:()=>void;onDelete:()=>void;onDuplicate?:()=>void;
  onRename:()=>void;onTexts:()=>void;onParts:()=>void;onPrint:()=>void;
  dialog?:ReactNode;
  projectName:string;hasFile:boolean;dirty:boolean;baseRevision:string;
  sheets:readonly {id:string;title:string}[];activeSheetId:string;
  catalog:readonly CatalogSymbol[];tree:readonly TreeItem[];
  selected:SelectedInstance|null;diagnostics:readonly DiagnosticItem[];
  groupSelectionIds?:readonly string[];clipboardSummary?:string;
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
  onOpen?:()=>void;onNew?:()=>void;onAddSheet?:()=>void;
  onPaperChange?:(paper:'A4'|'A3'|'A2')=>void;activePaper?:'A4'|'A3'|'A2';
  onSaveAs?:()=>void;onExport?:(format:'svg'|'png300')=>void;
  onCopy?:()=>void;onPaste?:()=>void;onSelectAll?:()=>void;propertiesRequest?:number;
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

function Inspector({selected,revision,send,hostError,locked}:{
  locked:boolean;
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
    <Text size="sm" fw={600} title={selected.id}>{selected.refdes}</Text>
    {locked&&<Text size="xs" c="dimmed">В примере обозначение и номинал доступны только для чтения.</Text>}
    <TextInput size="xs" label="Позиционное обозначение" readOnly={locked} value={refdes}
      onChange={e=>setRefdes(e.currentTarget.value)} onBlur={refdesCommit}
      onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setRefdes(selected.refdes);e.stopPropagation();}}}/>
    <TextInput size="xs" label="Номинал" readOnly={locked} value={valueDraft} data-testid="inspector-nominal"
      maxLength={128} description={locked?undefined:'Enter — применить, Esc — отменить'}
      onChange={e=>setValueDraft(e.currentTarget.value)} onBlur={valueCommit}
      onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setValueDraft(selected.value);e.stopPropagation();}}}/>
    {hostError&&<Text size="xs" c="red" role="alert" data-testid="inspector-host-error">{hostError}</Text>}
    <Group grow wrap="nowrap" gap="xs">
      <NumericAxis selected={selected} axis="x" revision={revision} send={send}/>
      <NumericAxis selected={selected} axis="y" revision={revision} send={send}/>
    </Group>
    <Text size="xs">Поворот: {selected.rotationDeg}°</Text>
    <Divider label="Выводы и цепи"/>
    {selected.physicalPins.map(pin=><Group key={pin.number} justify="space-between">
      <Text size="xs">№ {pin.number}</Text><Text c="dimmed" size="xs">{pin.netName??'Не подключён'}</Text>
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

const catalogNames = new Map(Object.entries({
  'resistor.fixed':'Постоянный резистор',
  'resistor.variable':'Переменный резистор',
  'capacitor.fixed':'Конденсатор постоянной ёмкости',
  'capacitor.polarized':'Полярный конденсатор',
  'transistor.mosfet_n_enh':'Полевой транзистор с индуцированным n-каналом',
  'diode.schottky':'Диод Шоттки',
  'inductor.ferromagnetic':'Катушка с ферромагнитным сердечником',
  'fuse.general':'Плавкий предохранитель',
  'reference.connector.x1':'Разъём X1',
  'reference.connector.x2':'Разъём X2',
  'reference.tl494cn':'ШИМ-контроллер TL494CN'
}));
const approvalNames={draft:'Черновик',approved:'Утверждено',blocked:'Заблокировано'};
function searchText(value:string){
  return value.toLocaleLowerCase('ru-RU').replaceAll('ё','е');
}

const startOrder=['symbol/resistor.fixed','symbol/capacitor.fixed'];
function catalogOrder(symbol:CatalogSymbol){
  const n=startOrder.indexOf(symbol.id);
  return n<0?startOrder.length:n;
}
function CatalogPanel({catalog,locked,onChoose}:{
  catalog:readonly CatalogSymbol[];locked:boolean;onChoose:(id:string)=>void
}){
  const search=useRef<HTMLInputElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState('');
  const [group,setGroup]=useState('');
  const [pins,setPins]=useState('');
  const [details,setDetails]=useState<string|null>(null);
  const [recent,setRecent]=useState<string[]>([]);
  const symbols=useMemo(()=>catalog.map(s=>{
    const fallback=catalogNames.get(s.category);
    const title=startOrder.includes(s.id)||s.name===s.id?(fallback??s.name):s.name;
    return {...s,title,group:s.group||'Прочие',
      index:searchText([title,s.name,s.category,s.id,s.keywords,fallback].join(' '))};
  }).sort((a,b)=>catalogOrder(a)-catalogOrder(b)),[catalog]);
  const groups=[...new Set(symbols.map(s=>s.group))].sort((a,b)=>a.localeCompare(b,'ru'));
  const counts=[...new Set(symbols.flatMap(s=>s.pinCount===undefined?[]:[s.pinCount]))].sort((a,b)=>a-b);
  const words=searchText(query).trim().split(/\s+/);
  const filtered=symbols.filter(s=>(!group||s.group===group)&&(!pins||String(s.pinCount)===pins)
    && words.every(word=>s.index.includes(word)));
  const selected=symbols.find(s=>s.id===details);
  const activeFilters=!!(query||group||pins);
  useEffect(()=>{if(list.current)list.current.scrollTop=0;},[query,group,pins]);
  function reset(){
    setQuery('');setGroup('');setPins('');search.current?.focus();
  }
  function choose(s:CatalogSymbol){
    if(locked||s.approval==='blocked')return;
    setDetails(null);
    setRecent(prev=>[s.id,...prev.filter(id=>id!==s.id)].slice(0,3));
    onChoose(s.id);
  }
  return <Stack gap={8} p="sm" h="100%">
    <Group justify="space-between" gap={4}>
      <Text size="sm" fw={600}>Библиотека УГО</Text>
      <Text size="xs" className="gscad-catalog-count" role="status">{filtered.length} из {symbols.length}</Text>
    </Group>
    <TextInput ref={search} size="sm" aria-label="Поиск УГО" leftSection={<Search size={15}/>}
      placeholder="Название, тег или ID" value={query} onChange={e=>setQuery(e.currentTarget.value)} data-testid="catalog-search"
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==='Escape'&&activeFilters){
          e.preventDefault();e.stopPropagation();
          if(query)setQuery('');else reset();
        }
        if(e.key==='Enter'&&filtered.length===1&&!e.repeat)choose(filtered[0]);
      }}
      rightSection={query&&<ActionIcon variant="subtle" aria-label="Очистить поиск"
        onClick={()=>{setQuery('');search.current?.focus();}}><X size={15}/></ActionIcon>}/>
    <div className="gscad-catalog-filters">
      <select aria-label="Группа УГО" title={group||'Все группы'} value={group} onChange={e=>setGroup(e.currentTarget.value)}>
        <option value="">Все группы</option>
        {groups.map(name=><option key={name}>{name}</option>)}
      </select>
      <select aria-label="Число выводов" title="Число выводов" value={pins} onChange={e=>setPins(e.currentTarget.value)}>
        <option value="">Выводы</option>
        {counts.map(n=><option key={n} value={n}>{n}</option>)}
      </select>
      {activeFilters&&<ActionIcon title="Сбросить фильтры" aria-label="Сбросить фильтры" variant="subtle"
        onClick={reset}><FilterX size={16}/></ActionIcon>}
    </div>
    {locked&&<Text className="gscad-catalog-hint" size="xs">
      В примере нельзя добавлять элементы. Для размещения УГО выберите «Файл» → «Новый проект A3».
    </Text>}
    {!locked&&recent.length>0&&<div className="gscad-catalog-recent" role="group" aria-label="Недавние УГО">
      <History size={15} aria-hidden="true"/>
      {recent.map(id=>{
        const s=symbols.find(item=>item.id===id);
        return s&&<button type="button" key={id} title={s.title} disabled={s.approval==='blocked'}
          aria-label={'Повторить выбор — '+s.title} onClick={()=>choose(s)}>{s.thumbnail??s.title}</button>;
      })}
    </div>}
    <div className="gscad-catalog-list" ref={list} data-testid="catalog-results">
      {filtered.map(s=><div key={s.id} className="gscad-catalog-row">
        <button type="button" className="gscad-catalog-item" data-testid={'catalog-item-'+s.id}
          disabled={locked||s.approval==='blocked'} title={s.title+' · '+s.id}
          aria-label={s.title+', '+approvalNames[s.approval]} onClick={()=>choose(s)}>
          <span className="gscad-symbol-preview" aria-hidden="true">{s.thumbnail??'Нет эскиза'}</span>
          <span className="gscad-symbol-info">
            <span>{s.title}</span>
            <small>{s.pinCount!==undefined?'Выводов '+s.pinCount+' · ':''}
              <span className="gscad-catalog-status" data-status={s.approval}>{approvalNames[s.approval]}</span>
            </small>
          </span>
        </button>
        <ActionIcon variant="subtle" title="Сведения об УГО" aria-label={'Сведения — '+s.title}
          data-testid={'catalog-info-'+s.id} onClick={()=>setDetails(s.id)}><Info size={16}/></ActionIcon>
      </div>)}
      {filtered.length===0&&<Text size="sm" c="dimmed">Совпадений нет. Измените запрос или сбросьте фильтры.</Text>}
    </div>
    <Modal opened={!!selected} onClose={()=>setDetails(null)} title={selected?.title}
      closeButtonProps={{'aria-label':'Закрыть сведения'}} centered data-testid="catalog-details">
      {selected&&<Stack gap="sm" className="gscad-catalog-details">
        <div className="gscad-catalog-art" aria-hidden="true">{selected.thumbnail}</div>
        <dl>
          <dt>Группа</dt><dd>{selected.group}</dd>
          <dt>ID</dt><dd>{selected.id}</dd>
          <dt>Выводов</dt><dd>{selected.pinCount??'Не указано'}</dd>
          <dt>Статус</dt><dd>{approvalNames[selected.approval]}</dd>
          <dt>Источники</dt><dd data-testid="catalog-sources">{selected.refs?.length
            ?selected.refs.map((ref,i)=><div key={i}>{ref}</div>):'Не указаны'}</dd>
        </dl>
        {selected.approval==='draft'&&<Text size="xs" c="dimmed">Соответствие обозначения ГОСТ ещё не подтверждено.</Text>}
        {!locked&&<Button disabled={selected.approval==='blocked'} onClick={()=>choose(selected)}>Выбрать для размещения</Button>}
      </Stack>}
    </Modal>
  </Stack>;
}

function ShellView(props:EditorShellProps & {scheme:'dark'|'light';palette:Palette;setPalette:(v:Palette)=>void}){
  const [sizes,setSizes]=useLocalStorage<DockLayout>({key:DOCK_LAYOUT_KEY,defaultValue:{}});
  // Mantine md switches the two fixed docks to overlays. Keep desktop choices
  // separate so that shrinking a window never stacks two open overlays.
  const compact=useMediaQuery('(max-width: 61.99em)',undefined,{getInitialValueInEffect:false});
  const short=useMediaQuery('(max-height: 650px)',false,{getInitialValueInEffect:false});
  const [collapsed,setCollapsed]=useState(short);
  const height=collapsed?76:154;
  const [desktopLeft,setDesktopLeft]=useState(true),[desktopRight,setDesktopRight]=useState(true);
  const [overlay,setOverlay]=useState<'catalog'|'inspector'|null>(null);
  const left=compact?overlay==='catalog':desktopLeft;
  const right=compact?overlay==='inspector':desktopRight;
  const catalogToggle=useRef<HTMLButtonElement>(null);
  const inspectorToggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(!compact)setOverlay(null);},[compact]);
  const [settings,setSettings]=useState(false),[exportDialog,setExportDialog]=useState(false);
  const [commandDialog,setCommandDialog]=useState(false),[diagnostics,setDiagnostics]=useState(false);
  const [commandQuery,setCommandQuery]=useState('');
  const [format,setFormat]=useState<'svg'|'png300'>('svg');
  const [propertiesOpen,setPropertiesOpen]=useState(false);
  const propertiesSeen=useRef(0);
  // The canvas context menu asks the shell to reveal the inspector in a modal;
  // the counter lets a repeated request reopen it after Escape.
  useEffect(()=>{
    if(props.propertiesRequest&&props.propertiesRequest!==propertiesSeen.current){
      propertiesSeen.current=props.propertiesRequest;setPropertiesOpen(true);
    }
  },[props.propertiesRequest]);
  useEffect(()=>{if(!props.selected)setPropertiesOpen(false);},[props.selected?.id]);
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
  function resetLayout(){resize.resetAll();setSizes({});setSplit(48);setDesktopLeft(true);setDesktopRight(true);setOverlay(null);}
  function changeSplit(p:number){setSplit(p);setSizes({...sizes,inspectorPercent:p});}
  useEffect(()=>{
    const onKey=(e:globalThis.KeyboardEvent)=>{
      const target=e.target instanceof Element?e.target:null;
      const editable=!!target?.closest('input,textarea,select,[role="textbox"],[role="searchbox"],[role="combobox"],[role="spinbutton"]')
        || (target instanceof HTMLElement && target.isContentEditable);
      const dialogOpen=!!props.dialog||settings||exportDialog||commandDialog||propertiesOpen||!!target?.closest('[role="dialog"]');
      if(compact&&overlay&&!dialogOpen&&!e.defaultPrevented&&!e.isComposing&&e.key==='Escape'){
        e.preventDefault();
        setOverlay(null);
        (overlay==='catalog'?catalogToggle:inspectorToggle).current?.focus();
        return;
      }
      if((props.tool==='place'||props.tool==='text')&&!editable&&!dialogOpen&&!e.isComposing&&e.key==='Escape'){
        e.preventDefault();props.onToolChange('select');return;
      }
      const action=resolveShellShortcut(e,{editable,dialogOpen});
      // Suppress browser Save Page / Save As Page even when an inspector draft cannot be saved.
      if(!action){
        if(!dialogOpen&&!e.isComposing&&!e.altKey&&e.ctrlKey!==e.metaKey&&shortcutKey(e)==='s')
          e.preventDefault();
        return;
      }
      e.preventDefault();
      if(action==='save'&&!props.canSave || action==='saveAs'&&!props.onSaveAs || action==='undo'&&!props.canUndo || action==='redo'&&!props.canRedo)return;
      if(action==='copy'&&!props.onCopy || action==='paste'&&!props.onPaste || action==='duplicate'&&!props.onDuplicate)return;
      if(action==='palette')setCommandDialog(true);
      else if(action==='export')setExportDialog(true);
      else if(action==='save')props.onSave();
      else if(action==='saveAs')props.onSaveAs?.();
      else if(action==='undo')props.onUndo();
      else if(action==='redo')props.onRedo();
      else if(action==='copy')props.onCopy?.();
      else if(action==='paste')props.onPaste?.();
      else if(action==='selectAll')props.onSelectAll?.();
      else if(action==='duplicate')props.onDuplicate?.();
      else if(action==='properties'){if(props.selected)setPropertiesOpen(true);}
      else if(action==='select'||action==='wire'||action==='pan'||action==='text'||action==='junction')props.onToolChange(action);
    };
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
  },[props.dialog,props.tool,props.onToolChange,props.onSave,props.onSaveAs,props.onUndo,props.onRedo,props.canSave,props.canUndo,props.canRedo,props.onCopy,props.onPaste,props.onSelectAll,props.onDuplicate,props.selected,settings,exportDialog,commandDialog,propertiesOpen,compact,overlay]);
  const commands=[
    {label:'Сохранить',ok:props.canSave,run:props.onSave},
    {label:'Сохранить как…',ok:!!props.onSaveAs,run:()=>props.onSaveAs?.()},
    {label:'Экспорт',ok:true,run:()=>setExportDialog(true)},
    {label:'Настройки',ok:true,run:()=>setSettings(true)},
    {label:'Создать проект',ok:!!props.onNew,run:()=>props.onNew?.()},
    {label:'Открыть файл',ok:!!props.onOpen,run:()=>props.onOpen?.()},
    {label:'Переименовать проект и лист',ok:!!props.onAddSheet,run:props.onRename},
    {label:'Перечень элементов',ok:true,run:props.onParts},
    {label:'Надписи на листе',ok:!!props.onAddSheet,run:props.onTexts},
    {label:'Печать',ok:true,run:props.onPrint},
    {label:'Сбросить панели',ok:true,run:resetLayout}
  ].filter(a=>a.label.toLocaleLowerCase('ru-RU').includes(commandQuery.toLocaleLowerCase('ru-RU')));
  return <>
    <AppShell padding={0} header={{height}} footer={{height:30}}
      navbar={{width:256,breakpoint:'md',collapsed:{mobile:!left,desktop:!left}}}
      aside={{width:318,breakpoint:'md',collapsed:{mobile:!right,desktop:!right}}}
      resize={compact?undefined:resize} transitionDuration={0}>
      <AppShell.Header className="gscad-header" data-testid="project-toolbar">
        <Group justify="space-between" h={44} px="sm" gap="xs" wrap="nowrap">
          <Group gap="xs" wrap="nowrap" className="gscad-header-project">
            <ActionIcon ref={catalogToggle} aria-label="Показать библиотеку УГО" aria-expanded={left} aria-controls="gscad-catalog"
              variant="subtle" onClick={()=>compact?setOverlay(left?null:'catalog'):setDesktopLeft(v=>!v)}><MenuIcon size={18}/></ActionIcon>
            <Text size="sm" fw={700} visibleFrom="md">GOST CAD</Text>
            <Menu position="bottom-start"><Menu.Target><Button variant="subtle" size="compact-sm">Файл</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item data-testid="new-project" onClick={props.onNew} disabled={!props.onNew}>Новый проект A3</Menu.Item>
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
            <Menu position="bottom-start"><Menu.Target><Button variant="subtle" size="compact-sm">Правка</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item data-testid="duplicate-component" onClick={props.onDuplicate} disabled={!props.onDuplicate}>Дублировать выделенное · Ctrl+D</Menu.Item>
                <Menu.Item data-testid="copy-component" onClick={props.onCopy} disabled={!props.onCopy}>Копировать выделенное · Ctrl+C</Menu.Item>
                <Menu.Divider/>
                <Menu.Item data-testid="paste-component" onClick={props.onPaste} disabled={!props.onPaste}>Вставить независимую копию · Ctrl+V</Menu.Item>
              </Menu.Dropdown>
            </Menu>
            <Text size="sm" fw={600} truncate title={props.projectName} className="gscad-project-label">{props.projectName}</Text>
            {props.dirty&&<Badge size="xs" color="yellow">Не сохранено</Badge>}
          </Group>
          <Group gap={4} wrap="nowrap" className="gscad-header-actions">
            <ActionIcon aria-label="Отменить" variant="subtle" disabled={!props.canUndo} onClick={props.onUndo}><Undo2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Повторить" variant="subtle" disabled={!props.canRedo} onClick={props.onRedo}><Redo2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Сохранить" data-testid="save-project" variant="subtle" disabled={!props.canSave} onClick={props.onSave}><Save size={17}/></ActionIcon>
            <ActionIcon aria-label="Команды Ctrl+K" variant="subtle" onClick={()=>setCommandDialog(true)}><Search size={17}/></ActionIcon>
            <ActionIcon aria-label="Настройки" variant="subtle" onClick={()=>setSettings(true)}><Settings2 size={17}/></ActionIcon>
            <ActionIcon aria-label="Переключить тему" data-testid="toggle-theme" variant="subtle" onClick={()=>props.setPalette(props.scheme==='dark'?'light':'dark')}>{props.scheme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</ActionIcon>
            <ActionIcon ref={inspectorToggle} aria-label="Показать инспектор" aria-expanded={right} aria-controls="gscad-inspector"
              variant="subtle" onClick={()=>compact?setOverlay(right?null:'inspector'):setDesktopRight(v=>!v)}><FolderTree size={17}/></ActionIcon>
            <Button leftSection={<FileDown size={15}/>} size="compact-sm" onClick={()=>setExportDialog(true)}>Экспорт</Button>
          </Group>
        </Group>
        <Ribbon editor={props} collapsed={collapsed} onCollapse={setCollapsed}
          settings={()=>setSettings(true)} reset={resetLayout}
          catalog={()=>{
            if(compact)setOverlay('catalog');else setDesktopLeft(true);
            requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('#gscad-catalog input')?.focus());
          }}
          inspector={()=>compact?setOverlay('inspector'):setDesktopRight(true)}
          diagnostics={()=>setDiagnostics(v=>!v)} focused={!left&&!right}
          focus={()=>{
            if(compact){setOverlay(null);setCollapsed(true);}
            else{setDesktopLeft(!left&&!right);setDesktopRight(!left&&!right);}
          }}/>
      </AppShell.Header>
      <AppShell.Navbar id="gscad-catalog" aria-label="Библиотека УГО" inert={!left} className="gscad-dock">
        <CatalogPanel key={props.onAddSheet?'authoring':'example'} catalog={props.catalog} locked={!props.onAddSheet}
          onChoose={id=>{
            props.onPlaceSymbol(id);
            if(compact){setOverlay(null);catalogToggle.current?.focus();}
          }}/>
      </AppShell.Navbar>
      <AppShell.Main className="gscad-center"><div className="gscad-center-inner" style={{height:`calc(100dvh - ${height+30}px)`}}>
        <Tabs value={props.activeSheetId} onChange={id=>{if(id)props.onSelectSheet(id);}} keepMounted={false} className="gscad-sheet-tabs">
          <Tabs.List>{props.sheets.map(s=><Tabs.Tab key={s.id} value={s.id}>{s.title}</Tabs.Tab>)}</Tabs.List>
        </Tabs>
        <div className="gscad-canvas-slot" data-testid="gscad-canvas-slot" role="region" aria-label="Область схемы">
          {props.canvas??<Text size="sm" c="dimmed">CAD-холст не подключён</Text>}
        </div>
        {collapsed&&<Group className="gscad-toolbar" px="sm" gap={4} wrap="nowrap">
          {([
            ['select',MousePointer2,'Выбор V'],['wire',Cable,'Провод W'],
            ['text',TypeIcon,'Текст T'],['pan',Hand,'Панорама H'],
            ['junction',CircleDot,'Явный узел J']
          ] as const).map(([mode,Icon,label])=>
            <Tooltip key={mode} label={label}><ActionIcon size="lg" variant={props.tool===mode?'filled':'subtle'}
              aria-label={label} data-testid={'tool-'+mode} aria-pressed={props.tool===mode} onClick={()=>props.onToolChange(mode)}>
              <Icon size={18}/></ActionIcon></Tooltip>)}
          <Divider orientation="vertical"/>
          <Tooltip label="Показать сетку"><ActionIcon size="lg" aria-label="Показать сетку" data-testid="toggle-grid-visible" aria-pressed={props.gridVisible}
            variant={props.gridVisible?'light':'subtle'} onClick={()=>props.onToggleGrid(!props.gridVisible)}>
            <Grid3X3 size={18}/></ActionIcon></Tooltip>
          <Tooltip label="Привязка"><ActionIcon size="lg" aria-label="Привязка к сетке" data-testid="toggle-grid-snap" aria-pressed={props.snapEnabled}
            variant={props.snapEnabled?'light':'subtle'} onClick={()=>props.onToggleSnap(!props.snapEnabled)}>
            <Magnet size={18}/></ActionIcon></Tooltip>
          <div className="gscad-toolbar-spacer"/>
          <Button size="compact-sm" variant="subtle" leftSection={<AlertTriangle size={15}/>}
            onClick={()=>setDiagnostics(v=>!v)}>ERC/DRC {props.diagnostics.length}</Button>
        </Group>}
        {diagnostics&&<ScrollArea h={120} className="gscad-diagnostics" aria-label="Журнал диагностики">
          {props.diagnostics.length===0?<Text size="sm" p="sm">Сообщений нет. Это не доказывает корректность схемы.</Text>:
            props.diagnostics.map(d=><Text key={d.id} size="xs" p="xs">[{d.severity}] {d.message}</Text>)}
        </ScrollArea>}
      </div></AppShell.Main>
      <AppShell.Aside id="gscad-inspector" aria-label="Инспектор" inert={!right} className="gscad-dock">
        <RightSplit percent={split} onChange={changeSplit}
          top={<><Text size="sm" fw={600} p="sm">Структура проекта</Text>
            <ScrollArea h="calc(100% - 44px)">{props.tree.map(n=><NavLink key={n.id} label={n.label}
              pl={12+(n.indent??0)*16} active={n.kind==='instance'&&(n.id==='instance:'+props.selected?.id||!!props.groupSelectionIds?.some(id=>n.id==='instance:'+id))} onClick={()=>props.onSelectTreeItem(n.id)}
              leftSection={<FolderTree size={14}/>} />)}</ScrollArea></>}
          bottom={<><Text fw={600} size="sm" p="sm">Свойства</Text>
            <ScrollArea h="calc(100% - 44px)">{(props.groupSelectionIds?.length??0)>1
              ?<Text size="sm" p="sm" data-testid="group-selection-summary">Выбрано УГО: {props.groupSelectionIds?.length}. Групповое изменение свойств пока недоступно.</Text>
              :<Inspector locked={!props.onAddSheet} selected={propertiesOpen?null:props.selected}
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
            <Text size="xs">Сетка {props.gridVisible?'вкл.':'выкл.'}</Text><Text size="xs">Привязка {props.snapEnabled?'вкл.':'выкл.'}</Text>
            <Text size="xs">{props.dirty?'Не сохранено':props.hasFile?'Сохранено':props.onAddSheet?'Новый проект':'Пример'}</Text>
          </Group>
        </Group>
      </AppShell.Footer>
    </AppShell>
    {props.dialog}
    <Modal opened={propertiesOpen&&!!props.selected} onClose={()=>setPropertiesOpen(false)}
      title={'Свойства элемента '+(props.selected?.refdes??'')} centered size="md" data-testid="properties-dialog">
      <Inspector locked={!props.onAddSheet} selected={props.selected}
        revision={props.baseRevision} send={props.onInspectorProposal} hostError={props.inspectorError}/>
      <Group justify="flex-end" mt="sm"><Button onClick={()=>setPropertiesOpen(false)}>Закрыть</Button></Group>
    </Modal>
    <Modal opened={settings} onClose={()=>setSettings(false)} title="Настройки интерфейса" centered>
      <Stack>
        <Text fw={600} size="sm">Цветовая тема</Text>
        <ThemeChoices value={props.palette} onChange={props.setPalette}/>
        <Text size="xs" c="dimmed">Тема меняет только интерфейс. Цвета печати остаются прежними.</Text>
        <Text fw={600} size="sm">Шрифт чертежа</Text>
        <SegmentedControl data={['A','B'].map(f=>({label:'OpenGOST '+f,value:f}))}
          value={props.fontType} onChange={f=>props.onFontType(f as 'A'|'B')}/>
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
    <Modal opened={commandDialog} onClose={()=>{setCommandDialog(false);setCommandQuery('');}} title="Команды" centered data-testid="command-palette">
      <TextInput data-autofocus onKeyDown={e=>{
        if(e.key==='Enter'&&!e.nativeEvent.isComposing&&commands.length===1&&commands[0].ok){
          e.preventDefault();setCommandDialog(false);setCommandQuery('');commands[0].run();
        }
      }} value={commandQuery} onChange={e=>setCommandQuery(e.currentTarget.value)}
        placeholder="Поиск команды" aria-label="Поиск команды" autoFocus/>
      {!commands.length&&<Text role="status" mt="sm" size="sm">Команда не найдена</Text>}
      <Stack gap={4} mt="sm">{commands.map(a=><Button key={a.label} variant="subtle" justify="flex-start"
        disabled={!a.ok} onClick={()=>{setCommandDialog(false);setCommandQuery('');a.run();}}>{a.label}</Button>)}</Stack>
    </Modal>
  </>;
}

export function EditorShell(props:EditorShellProps){
  const {palette,setPalette,scheme}=usePalette();
  return <MantineProvider forceColorScheme={scheme}>
    <div className="gscad-app" data-testid="editor-root">
      <ShellView {...props} scheme={scheme} palette={palette} setPalette={setPalette}/>
    </div>
  </MantineProvider>;
}
