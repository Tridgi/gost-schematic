import {useLayoutEffect} from 'react';
import {useLocalStorage} from '@mantine/hooks';
import {Check} from 'lucide-react';
import {visualTokens} from './tokens';
import './palette.css';

export type Palette=keyof typeof visualTokens;
const names:Record<Palette,string>={
  dark:'OctoLink',light:'Светлая',graphite:'Графит',green:'Фосфор',amber:'Янтарь',violet:'Ультрафиолет'
};
export function usePalette(){
  const [stored,setPalette]=useLocalStorage<Palette>({key:'gscad:ui:theme:v1',defaultValue:'dark',
    getInitialValueInEffect:false});
  const palette:Palette=Object.hasOwn(names,stored)?stored:'dark';
  useLayoutEffect(()=>{
    const root=document.documentElement;
    root.dataset.palette=palette;
    for(const [key,value] of Object.entries(visualTokens[palette]))
      root.style.setProperty('--gscad-'+(key==='selection'?'selected':key),value);
  },[palette]);
  return {palette,setPalette,scheme:palette==='light'?'light' as const:'dark' as const};
}
export function ThemeChoices({value,onChange}:{value:Palette;onChange:(id:Palette)=>void}){
  return <div className="theme-choices" role="group" aria-label="Цветовая тема">
    {(Object.keys(names) as Palette[]).map(id=>{
      const c=visualTokens[id];
      return <button key={id} type="button" aria-pressed={id===value} data-testid={'theme-'+id}
        style={{background:c.surface,color:c.ink}} onClick={()=>onChange(id)}>
        <span aria-hidden="true" style={{background:c.root,color:c.accent}}>
          {id===value?<Check size={17}/>:id==='light' || id==='dark'?'Aa':'>_'}
        </span>{names[id]}
      </button>;
    })}
  </div>;
}
