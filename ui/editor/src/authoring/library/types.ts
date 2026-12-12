import type {ElectricalType,Primitive,SymbolPin} from '../../model/contract';

/** One candidate UGO, coordinates and stroke widths in integer micrometres.
 * id is the part id, e.g. 'diode.schottky'. Symbol id is 'symbol/'+id.
 * Pin numbering identifies functional terminals, not a package footprint.
 */
export interface LibraryEntry {
  id:string;
  prefix:string;
  name:string;
  group:string;
  value:string;
  refs:string[];
  pins:(SymbolPin & {name:string; electrical_type?:ElectricalType})[];
  graphics:Primitive[];
  keywords?:string;
}
