import type { PinRef, PointUm, ProjectFileV2 } from '../model/contract';
import { AuthoringSession, newBlankProject } from './session';

const supplyPart = 'example.dc-supply';
const supplySymbol = 'symbol/' + supplyPart;

/** A fresh, editable demo; the supply symbol is local to this example, not a catalog change. */
export function createStarterExample(): ProjectFileV2 {
  const blank = newBlankProject();
  blank.project.title = 'Пример: светодиод от 5 В';
  blank.project.sheets[0].name = 'Светодиод от 5 В';
  blank.project.sheets[0].title_block.title = 'Светодиод от 5 В';
  blank.workspace.camera_center_um = [148500,105000];
  blank.project.part_definitions.push({
    id: supplyPart, reference_prefix: 'GB', symbol_ids: [supplySymbol],
    physical_pins: [
      {number:'1',name:'+5 В',electrical_type:'power_output'},
      {number:'2',name:'0 В',electrical_type:'passive'},
    ],
  });
  blank.project.symbol_definitions.push({
    id:supplySymbol, part_id:supplyPart, revision:1, status:'draft', standard_refs:[],
    pins:[
      {physical_pin_number:'1',at_um:[-10000,0],side:'left'},
      {physical_pin_number:'2',at_um:[10000,0],side:'right'},
    ],
    graphics:[
      {kind:'line',points_um:[[-10000,0],[-1800,0]],stroke_um:350},
      {kind:'line',points_um:[[-1800,-5000],[-1800,5000]],stroke_um:350},
      {kind:'line',points_um:[[1800,-3000],[1800,3000]],stroke_um:650},
      {kind:'line',points_um:[[1800,0],[10000,0]],stroke_um:350},
    ],
  });
  const a = new AuthoringSession(blank);
  const tx = (name:string) => a.newTransaction('demo-'+name);
  a.setPaper(tx('paper'),'A4');
  const r = a.place(tx('resistor'),'symbol/resistor.fixed',[100000,75000]);
  const led = a.place(tx('led'),'symbol/diode.led',[193000,75000]);
  const supply = a.place(tx('source'),supplySymbol,[148000,135000]);
  a.updateProperty(tx('resistance'),r,'value','330 Ом');
  a.updateProperty(tx('voltage'),supply,'value','5 В');

  const instances = a.file.project.sheets[0].instances;
  const pin = (id:string, number:string):PinRef => {
    const instance = instances.find(i=>i.id===id);
    if (!instance) throw Error('DEMO_MISSING_INSTANCE');
    return {component_id:instance.component_id,physical_pin_number:number};
  };
  const connect = (name:string,start:PinRef,end:PinRef,bends:PointUm[]=[]) =>
    a.connect(tx(name),start,end,bends);
  connect('positive',pin(supply,'1'),pin(r,'1'),[[45000,135000],[45000,75000]]);
  connect('current',pin(r,'2'),pin(led,'1'));
  connect('return',pin(led,'2'),pin(supply,'2'),[[250000,75000],[250000,135000]]);
  a.addText(tx('caption'),'Светодиод от 5 В',[56000,48000],5000);
  a.addText(tx('plus'),'+5 В',[116000,128000],3500);
  a.addText(tx('zero'),'0 В',[170000,128000],3500);
  const result = a.file;
  for (const [i,name] of ['+5 В','R1 → VD1','0 В'].entries()) result.project.nets[i].name=name;
  return result;
}
