import {useState,type ReactNode} from 'react';
import {ChevronDown,ChevronUp,RotateCw,Trash2,Copy,BookOpen,SquarePlus,
  FilePenLine,Scan,Monitor,Palette,Columns2,PanelLeft,PanelRight,
  FilePlus2,FolderOpen,ClipboardList,ALargeSmall,Type,FileDown,FileImage,Undo2,
  Cable,CircleDot,Grid3X3,Magnet,Hand,MousePointer2,TriangleAlert,Printer,FileText,
  type LucideIcon} from 'lucide-react';
import type {EditorShellProps,ToolMode} from './EditorShell';
import './ribbon.css';

type CommandProps={
  icon:LucideIcon;label:string;run?:()=>void;hint?:string;active?:boolean;disabled?:boolean;testId?:string
};
function Command({icon:Icon,label,run,hint,active,disabled,testId}:CommandProps){
  return <button type="button" className="ribbon-command" title={hint??label} aria-label={hint??label}
    aria-pressed={active} disabled={disabled||!run} onClick={run} data-testid={testId}>
    <Icon size={21} strokeWidth={1.7}/><span>{label}</span>
  </button>;
}
function Group({title,children}:{title:string;children:ReactNode}){
  return <div className="ribbon-section" role="group" aria-label={title}>
    <div>{children}</div><small>{title}</small>
  </div>;
}
type Props={
  editor:EditorShellProps;collapsed:boolean;onCollapse:(v:boolean)=>void;
  settings:()=>void;catalog:()=>void;inspector:()=>void;reset:()=>void;
  diagnostics:()=>void;focus:()=>void;focused:boolean;
};
const pages=['Главная','Вставка','Разметка','Вид'] as const;
export function Ribbon({editor:e,collapsed,onCollapse,settings,catalog,inspector,reset,focus,focused,diagnostics}:Props){
  const [page,setPage]=useState<typeof pages[number]>('Главная');
  const editable=!!e.onAddSheet;
  const tool=(mode:ToolMode,label:string,icon:LucideIcon,hint:string)=>
    <Command icon={icon} label={label} hint={hint} testId={'tool-'+mode}
      disabled={mode==='text'&&!editable} active={e.tool===mode} run={()=>e.onToolChange(mode)}/>;
  const fit=<Command label="Вписать" hint="Вписать в окно" icon={Scan} run={e.onFitPage}/>;
  const text=tool('text','Текст',Type,'Текст T');
  const wire=tool('wire','Провод',Cable,'Провод W');
  const node=tool('junction','Узел',CircleDot,'Явный узел J');
  const browse=<Command label="Библиотека" icon={BookOpen} run={catalog}/>;
  const grid=<Command icon={Grid3X3} label="Сетка" hint="Показать сетку" active={e.gridVisible}
    testId="toggle-grid-visible" run={()=>e.onToggleGrid(!e.gridVisible)}/>;
  const snap=<Command icon={Magnet} label="Привязка" hint="Привязка к сетке" active={e.snapEnabled}
    testId="toggle-grid-snap" run={()=>e.onToggleSnap(!e.snapEnabled)}/>;
  const fonts=<Group title="Шрифт чертежа">
    {(['A','B'] as const).map(f=><Command key={f} icon={ALargeSmall} label={'Тип '+f}
      hint={'OpenGOST '+f} active={e.fontType===f} run={()=>e.onFontType(f)}/>)}
  </Group>;
  return <div className="ribbon">
    <nav aria-label="Вкладки ленты">
      {pages.map(p=><button type="button" key={p} aria-pressed={page===p&&!collapsed}
        onClick={()=>{setPage(p);onCollapse(false);}}>{p}</button>)}
      <button className="ribbon-collapse" title={collapsed?'Развернуть ленту':'Свернуть ленту'}
        aria-label={collapsed?'Развернуть ленту':'Свернуть ленту'} onClick={()=>onCollapse(!collapsed)}>
        {collapsed?<ChevronDown size={16}/>:<ChevronUp size={16}/>}
      </button>
    </nav>
    {!collapsed&&<div className="ribbon-body" key={page}>
      {page==='Главная'&&<>
        <Group title="Инструменты">{tool('select','Выбор',MousePointer2,'Выбор V')}
          {tool('pan','Сдвиг',Hand,'Панорама H')}{wire}{node}{text}</Group>
        <Group title="Компонент">
          <Command icon={Copy} label="Копия" hint="Дублировать элемент" disabled={!editable||!e.selected} run={e.onDuplicate}/>
          <Command icon={RotateCw} label="Повернуть" disabled={!e.selected} run={e.onRotate}/>
          <Command icon={Trash2} label="Удалить" disabled={!editable||!e.selected} run={e.onDelete}/>
        </Group>
        <Group title="Рабочее поле">{grid}{snap}{fit}</Group>
        <Group title="Проверка">
          <Command icon={TriangleAlert} label="Проверка" hint={'ERC/DRC '+e.diagnostics.length} run={diagnostics}/>
          <Command icon={ClipboardList} label="Перечень" run={e.onParts}/>
        </Group>
      </>}
      {page==='Вставка'&&<>
        <Group title="Проект"><Command icon={FilePlus2} label="Создать" run={e.onNew}/>
          <Command icon={FolderOpen} label="Открыть" run={e.onOpen}/></Group>
        <Group title="Схема">{browse}{wire}{node}
          <Command icon={SquarePlus} label="Новый лист" run={e.onAddSheet}/></Group>
        <Group title="Надписи">{text}<Command icon={FileText} label="Все надписи" run={e.onTexts} disabled={!editable}/></Group>
        {fonts}
      </>}
      {page==='Разметка'&&<>
        <Group title="Формат листа">
          {(['A4','A3','A2'] as const).map(p=><Command icon={FileText} key={p} label={p}
            active={p===e.activePaper} disabled={!e.onPaperChange||p===e.activePaper}
            run={()=>e.onPaperChange?.(p)}/>)}
        </Group>
        <Group title="Документ">
          <Command icon={FilePenLine} label="Названия" run={e.onRename} disabled={!editable}/>
          <Command icon={SquarePlus} label="Новый лист" run={e.onAddSheet}/>
          <Command icon={ClipboardList} label="Перечень" run={e.onParts}/>
        </Group>
        {fonts}
        <Group title="Вывод">
          <Command icon={FileDown} label="SVG" run={()=>e.onExport?.('svg')}/>
          <Command icon={FileImage} label="PNG" run={()=>e.onExport?.('png300')}/>
          <Command icon={Printer} label="Печать" run={e.onPrint}/>
        </Group>
      </>}
      {page==='Вид'&&<>
        <Group title="Панели">
          <Command icon={PanelLeft} label="Каталог" run={catalog}/>
          <Command icon={PanelRight} label="Свойства" run={inspector}/>
          <Command icon={Columns2} label="Без панелей" active={focused} run={focus}/>
          <Command icon={Undo2} label="Сброс" run={reset}/>
        </Group>
        <Group title="Отображение">{grid}{snap}{fit}
          <Command icon={Monitor} label="100 %" run={()=>e.onZoomPercent?.(100)}/>
        </Group>
        <Group title="Оформление"><Command icon={Palette} label="Темы" run={settings}/></Group>
        {fonts}
      </>}
    </div>}
  </div>;
}
