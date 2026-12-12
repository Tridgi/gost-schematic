import type {PartDefinition, Project, SymbolDefinition} from '../../model/contract';
import {AUTHORING_PARTS, AUTHORING_SYMBOLS} from '../catalog';
import type {LibraryEntry} from './types';
import {passive} from './passive';
import {semiconductors} from './semiconductors';
import {switches} from './switches';
import {sources} from './sources';

export type Candidate = {
  part:PartDefinition; symbol:SymbolDefinition; name:string;
  group:string; value:string; keywords:string;
};

function candidate(item:LibraryEntry):Candidate {
  const symbolId='symbol/'+item.id;
  const part:PartDefinition={
    id:item.id,reference_prefix:item.prefix,symbol_ids:[symbolId],
    physical_pins:item.pins.map(p=>({number:p.physical_pin_number,name:p.name,
      electrical_type:p.electrical_type??'passive'}))
  };
  const symbol:SymbolDefinition={
    id:symbolId,part_id:item.id,status:'draft',revision:1,standard_refs:item.refs,
    pins:item.pins.map(({physical_pin_number,at_um,side})=>({physical_pin_number,at_um,side})),
    graphics:item.graphics
  };
  return {part,symbol,name:item.name,group:item.group,value:item.value,keywords:item.keywords??''};
}

export const library:Candidate[]=[
  {part:AUTHORING_PARTS[0],symbol:AUTHORING_SYMBOLS[0],name:'Постоянный резистор',
    group:'Резисторы',value:'1к',keywords:'сопротивление ом resistor'},
  {part:AUTHORING_PARTS[1],symbol:AUTHORING_SYMBOLS[1],name:'Конденсатор постоянной ёмкости',
    group:'Конденсаторы',value:'100н',keywords:'ёмкость capacitor'},
  ...[...passive,...semiconductors,...switches,...sources].map(candidate)
];
export const bySymbol=new Map(library.map(entry=>[entry.symbol.id,entry]));

// Stored definitions remain authoritative. Add a new library definition to a
// document only when it is actually used. This keeps old files and undo small.
export function availableSymbols(project:Project):SymbolDefinition[]{
  if(project.provenance.status!=='synthetic')return project.symbol_definitions;
  const present=new Map(project.symbol_definitions.map(s=>[s.id,s]));
  const parts=new Set(project.part_definitions.map(p=>p.id));
  const result:SymbolDefinition[]=[];
  for(const {symbol} of library){
    const stored=present.get(symbol.id);
    if(stored)result.push(stored);
    else if(!parts.has(symbol.part_id))result.push(symbol);
    present.delete(symbol.id);
  }
  return result.concat(Array.from(present.values()));
}

export function ensureSymbol(project:Project,id:string){
  const existing=project.symbol_definitions.find(s=>s.id===id);
  if(existing)return existing;
  const item=bySymbol.get(id);
  if(!item||project.part_definitions.some(p=>p.id===item.part.id))return undefined;
  const {symbol,part}=structuredClone(item);
  project.part_definitions.push(part);
  project.symbol_definitions.push(symbol);
  return symbol;
}
