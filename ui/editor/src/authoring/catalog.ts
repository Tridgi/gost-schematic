import type {PartDefinition,SymbolDefinition} from '../model/contract';
import generatedCatalog from './catalog.generated.json';

type Entry = {part:PartDefinition;symbol:SymbolDefinition;name:string;category:string;nominal:string|null};
const entries = generatedCatalog as unknown as Entry[];
export const AUTHORING_PARTS = entries.map(e=>e.part);
export const AUTHORING_SYMBOLS = entries.map(e=>e.symbol);
const bySymbol = new Map(entries.map(e=>[e.symbol.id,e]));
const byPart = new Map(entries.map(e=>[e.part.id,e]));
export function catalogDisplay(id:string):{name:string;category:string}|undefined {
  const e=bySymbol.get(id);
  return e?{name:e.name,category:e.category}:undefined;
}
export function catalogDefaultValue(partId:string):string {
  const nominal=byPart.get(partId)?.nominal;
  return nominal==='resistance'?'1к':nominal==='capacitance'?'100н':'';
}

/** Saved project definitions are snapshots; add missing IDs without rewriting old ink or pins. */
export function catalogAdditions(parts:readonly PartDefinition[],symbols:readonly SymbolDefinition[]){
  const partIds=new Set(parts.map(p=>p.id)),symbolIds=new Set(symbols.map(s=>s.id));
  return entries.filter(e=>!partIds.has(e.part.id)&&!symbolIds.has(e.symbol.id));
}
