import {useState} from 'react';
import {usePalette,ThemeChoices} from '../theme/Palette';
import {MantineProvider,Modal,Textarea,Button} from '@mantine/core';
import {ArrowUpRight, Bot, CircuitBoard, FilePlus2, FolderOpen, Layers3, Moon, Sun} from 'lucide-react';
import './start.css';

function Blueprint(){
  return <svg className="blueprint" viewBox="0 0 460 365" fill="none" aria-hidden="true">
    <defs>
      <pattern id="grid" width="18" height="18" patternUnits="userSpaceOnUse">
        <path d="M18 0H0V18" stroke="currentColor" opacity=".23"/>
      </pattern>
      <linearGradient id="glass" x2="1" y2="1">
        <stop stopColor="var(--gscad-raised)"/><stop offset="1" stopColor="var(--gscad-surface)"/>
      </linearGradient>
    </defs>
    <g stroke="currentColor" strokeDasharray="3 6" opacity=".55">
      <path d="M26 115v126m408-126v126M230 218v128M28 115L230 10l202 105"/>
    </g>
    {[90,52,14].map((y,i)=><g key={y} transform={`translate(230 ${y}) matrix(.96 .49 -.96 .49 0 0)`}>
      <rect width="210" height="210" rx="9" stroke="currentColor" fill="url(#glass)" opacity={.45+i*.25}/>
      <rect width="210" height="210" rx="9" fill="url(#grid)"/>
      {i===2&&<g stroke="currentColor" strokeWidth="3" strokeLinejoin="round">
        <path d="M30 90V50H80M130 50H180V92M180 104V160H30V114M166 92H194M166 104H194"/>
        <path d="M80 42H130V58H80Z M16 90H44 M22 102H38 M30 102V114"/>
        <path d="M180 50h14m-14 110h14" opacity=".5"/>
        {[50,160].map(cy=><circle key={cy} cx="180" cy={cy} r="4" fill="currentColor"/>)}
      </g>}
    </g>)}
  </svg>;
}

export function StartScreen({onNew,onOpen,onDemo,onImport,issue,ready}:{
  onImport:(json:string)=>void;onNew:()=>void;onOpen:()=>void;onDemo:()=>void;issue:string;ready:boolean
}){
  const {palette,setPalette,scheme}=usePalette();
  const [themes,setThemes]=useState(false);
  const [help,setHelp]=useState(false);
  const [json,setJson]=useState('');
  const [error,setError]=useState('');
  return <MantineProvider forceColorScheme={scheme}>
    <main className="start">
      <header><CircuitBoard size={28}/> GOST Schematic
        <button aria-label="Переключить тему" onClick={()=>setThemes(true)}>
          {scheme==='dark'?<Sun/>:<Moon/>}
        </button>
      </header>
      <div className="start-body">
        <section>
          <div className="start-copy">
            <h1>Редактор<br/>электрических схем</h1>
            <div className="start-actions">
              <button onClick={onNew} data-testid="start-new"><FilePlus2/>Создать проект</button>
              <button onClick={onOpen} data-testid="start-open"><FolderOpen/>Открыть файл</button>
            </div>
          </div>
          <Blueprint/>
        </section>
        {issue&&<div role="alert" className="start-error">{issue}</div>}
        <div className="start-links">
          <button disabled={!ready} onClick={onDemo} data-testid="start-demo">
            <Layers3/><span>Пример TL494<small>Тренировка разводки на готовом листе</small></span><ArrowUpRight/>
          </button>
          <button onClick={()=>setHelp(true)}>
            <Bot/><span>Работа с агентом<small>Как открыть проект из MCP</small></span><ArrowUpRight/>
          </button>
        </div>
      </div>
      <Modal opened={themes} title="Цветовая тема" centered onClose={()=>setThemes(false)} closeButtonProps={{'aria-label':'Закрыть'}}>
        <ThemeChoices value={palette} onChange={setPalette}/>
      </Modal>
      <Modal opened={help} onClose={()=>setHelp(false)} title="Работа с агентом" centered
        closeButtonProps={{'aria-label':'Закрыть'}}>
        <p>Попросите агента вернуть проект GOST Schematic версии 2. Вставьте JSON целиком, без разметки чата.</p>
        <Textarea label="JSON проекта" rows={6} value={json} spellCheck={false}
          placeholder='{"format":"gscad-project","format_version":2,…}'
          onChange={event=>{setJson(event.currentTarget.value);setError('');}}/>
        {error&&<p role="alert" style={{color:'var(--gscad-error)'}}>{error}</p>}
        <Button mt="md" fullWidth disabled={!json.trim()} onClick={()=>{
          try{onImport(json);}
          catch{setError('Не удалось проверить проект. Вставьте полный JSON версии 2 размером до 8 МБ.');}
        }}>Загрузить схему</Button>
        <p>Это отдельная копия. Сохраните её после проверки. Если агент прислал файл .gscad.json, выберите «Открыть файл» на стартовом экране.</p>
      </Modal>
    </main>
  </MantineProvider>;
}
