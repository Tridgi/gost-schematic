import type {LibraryEntry} from './types';
import type {PointUm, Primitive} from '../../model/contract';

/** DRAFT. ProjectV2 projection of src/gost_schematic/catalog revision 1.
 * Keep the same IDs and terminal numbers as symbols/{resistors,capacitors,fuses}
 * and inductors/*.json. Functional pin numbers do not specify a package.
 * Additional figures: ГОСТ 2.728-74 tables 1 and 4 (registry.md edition),
 * ГОСТ 2.730-73 table 9. Drawing scale, leads and defaults are editorial.
 */
type Pin = LibraryEntry['pins'][number];
const pin = (n:number,name:string,x:number,y:number,side:Pin['side']):Pin =>
  ({physical_pin_number:String(n), name, at_um:[x,y], side, electrical_type:'passive'});
const pair = (half:number,a='A',b='B') => [pin(1,a,-half,0,'left'),pin(2,b,half,0,'right')];
const line = (x:number,y:number,x2:number,y2:number,stroke_um=300):Primitive =>
  ({kind:'line',points_um:[[x,y],[x2,y2]],stroke_um});
const poly = (...points_um:PointUm[]):Primitive => ({kind:'polyline',points_um,stroke_um:300});
const box = (half:number):Primitive =>
  ({kind:'rect',points_um:[[-half,-2000],[half,2000]],stroke_um:300});
const leads = (half:number,edge:number) => [line(-half,0,-edge,0),line(edge,0,half,0)];
const resistor = () => [box(5000),...leads(9000,5000)];
const plates = () => [...leads(8000,750),line(-750,-4000,-750,4000),line(750,-4000,750,4000)];
const rc = (table:number,item:string) => [`ГОСТ 2.728-74, табл. ${table}, поз. ${item}`];

// ProjectV2 has no text primitive inside a symbol. Keep the distinguishing
// marks t°, −t°, U and Cu as strokes with no electrical pin semantics.
function nonlinear(kind:'ntc'|'ptc'|'varistor'):LibraryEntry {
  const ntc=kind==='ntc', voltage=kind==='varistor';
  const mark=voltage
    ? [poly([0,3000],[-250,4450],[0,4800],[850,4800],[1250,4400],[1500,3000])]
    : [poly([1700,2900],[1400,4650],[1650,4800],[2100,4650]),line(1050,3450,2400,3450),
       poly([2800,3200],[2800,2750],[3350,2750],[3350,3300],[2800,3300],[2800,3200])];
  if(ntc)mark.push(line(-700,3950,600,3950));
  return {
    id:'resistor.'+kind, prefix:voltage?'RU':'RK', group:voltage?'Защита':'Резисторы',
    name:voltage?'Варистор':ntc?'Термистор NTC':'Позистор PTC',
    keywords:voltage?'ограничитель напряжения MOV':'терморезистор прямого подогрева',
    value:voltage?'':'10к', refs:rc(1,voltage?'14':'13а'), pins:pair(9000),
    graphics:[...resistor(),poly([-9000,5000],[-4500,5000],[4500,-5000]),...mark]
  };
}

const resistive:LibraryEntry[]=[
  {id:'resistor.variable',prefix:'R',name:'Переменный резистор',group:'Резисторы',
    keywords:'потенциометр движок',value:'10к',refs:rc(1,'4'),
    pins:[...pair(9000),pin(3,'W',0,-9000,'top')],
    graphics:[...resistor(),line(0,-9000,0,-2000),line(-1000,-3500,0,-2000),line(1000,-3500,0,-2000)]},
  {id:'resistor.trimmer',prefix:'R',name:'Подстроечный резистор',group:'Резисторы',
    keywords:'триммер потенциометр',value:'10к',refs:rc(1,'9'),
    pins:[...pair(9000),pin(3,'W',9000,-5000,'right')],
    graphics:[...resistor(),line(0,-2000,0,-5000),line(0,-5000,9000,-5000)]},
  {id:'resistor.double_tapped',prefix:'R',name:'Резистор с двумя отводами',group:'Резисторы',
    value:'1к',refs:rc(1,'2в'),
    pins:[...pair(9000),pin(3,'TAP1',-2500,9000,'bottom'),pin(4,'TAP2',2500,9000,'bottom')],
    graphics:[...resistor(),line(-2500,2000,-2500,9000),line(2500,2000,2500,9000)]},
  nonlinear('ntc'),nonlinear('ptc'),nonlinear('varistor'),
  {id:'photo.photoresistor',prefix:'R',name:'Фоторезистор',group:'Резисторы',
    keywords:'LDR свет',value:'',refs:['ГОСТ 2.730-73, табл. 9, поз. 1а'],pins:pair(9000),
    graphics:[...resistor(),...[-4000,-1500].flatMap(x=>[
      line(x-4000,-7500,x,-3500),poly([x-1700,-4200],[x,-3500],[x-700,-5200])
    ])]},
  {id:'fuse.general',prefix:'FU',name:'Плавкий предохранитель',group:'Защита',
    value:'1 А',refs:['ГОСТ 2.727-68, табл. 3, поз. 2'],pins:pair(9000),
    graphics:[box(4000),...leads(9000,4000),line(-4000,0,4000,0)]}
];

const capacitive:LibraryEntry[]=[
  {id:'capacitor.polarized',prefix:'C',name:'Поляризованный конденсатор',group:'Конденсаторы',
    value:'10мк',refs:rc(4,'1, примечание'),pins:pair(8000,'PLUS','MINUS'),
    graphics:[...plates(),line(-3500,-4000,-2500,-4000),line(-3000,-4500,-3000,-3500)]},
  {id:'capacitor.electrolytic',prefix:'C',name:'Электролитический конденсатор',group:'Конденсаторы',
    value:'100мк',refs:rc(4,'2а'),pins:pair(9000,'PLUS','MINUS'),
    graphics:[...leads(9000,2250),...[-2250,750].flatMap(x=>[
      line(x,-4000,x+1500,-4000),line(x+1500,-4000,x+1500,4000),
      line(x+1500,4000,x,4000),line(x,4000,x,-4000)
    ]),line(-4000,-4500,-3000,-4500),line(-3500,-5000,-3500,-4000)]},
  {id:'capacitor.variable',prefix:'C',name:'Конденсатор переменной ёмкости',group:'Конденсаторы',
    keywords:'КПЕ',value:'100п',refs:rc(4,'8'),pins:pair(8000),
    graphics:[...plates(),line(-5000,5000,5000,-5000),poly([3000,-4400],[5000,-5000],[4400,-3000])]},
  {id:'capacitor.trimmer',prefix:'C',name:'Подстроечный конденсатор',group:'Конденсаторы',
    keywords:'триммер',value:'30п',refs:rc(4,'10'),pins:pair(8000),
    graphics:[...plates(),line(-5000,5000,5000,-5000),line(3600,-6400,6400,-3600)]},
  {id:'capacitor.dual',prefix:'C',name:'Двухсекционный конденсатор',group:'Конденсаторы',
    keywords:'общая обкладка три вывода',value:'',refs:rc(4,'3а'),
    pins:[pin(1,'A',-6000,-8000,'top'),pin(2,'B',6000,-8000,'top'),pin(3,'COMMON',0,8000,'bottom')],
    graphics:[line(-6000,-8000,-6000,-750),line(6000,-8000,6000,-750),
      line(-10000,-750,-2000,-750),line(2000,-750,10000,-750),
      line(-10000,750,10000,750),line(0,750,0,8000)]}
];

// Same 4 × R2 mm profile and core/lead/contact dimensions as inductors.py.
// ProjectV2 only supports straight segments. 24 chords per semicircle give
// < 5 µm radial error including rounding. The apex and both ends are exact.
function lobe(x:number):Primitive {
  const points:PointUm[]=[];
  for(let i=0;i<=24;i++) {
    const t=i*Math.PI/24;
    points.push([x-Math.round(2000*Math.cos(t)), -Math.round(2000*Math.sin(t)) || 0]);
  }
  return poly(...points);
}
type Core='air'|'iron'|'ferrite'|'gap'|'powder'|'copper';
interface Winding {
  id:string; name:string; core?:Core; adjust?:boolean; taps?:number[]; sliders?:number[];
}
function winding({id,name,core='air',adjust,taps=[],sliders=[]}:Winding):LibraryEntry {
  const pins=pair(12000,'START','END');
  const graphics=[line(-12000,0,-8000,0),...[-6000,-2000,2000,6000].map(lobe),line(8000,0,12000,0)];
  const bar=(start:number,end:number,width=300)=>line(start,-3600,end,-3600,width);
  if(core==='gap')graphics.push(bar(-9000,-750),bar(750,9000));
  if(core==='powder')for(let x=-9000;x<9000;x+=3100)graphics.push(bar(x,Math.min(x+2000,9000)));
  if(core==='iron'||core==='copper')graphics.push(bar(-9000,9000));
  if(core==='ferrite')graphics.push(bar(-9000,9000,600));
  if(core==='copper')graphics.push(
    poly([13300,-4550],[13000,-4850],[12200,-4850],[12000,-4550],[12000,-2650],[12200,-2350],[13000,-2350],[13300,-2650]),
    poly([13900,-4000],[13900,-2650],[14200,-2350],[14800,-2350],[15100,-2650],[15100,-4000]),
    line(15100,-2650,15100,-2350)
  );
  if(adjust)graphics.push(line(-4000,2000,4000,-5500),line(4000,-5500,2700,-5500),line(4000,-5500,4000,-4200));
  for(const [i,turn] of taps.entries()) {
    const x=-6000+4000*turn;
    pins.push(pin(pins.length+1,'TAP'+(i+1),x,-9000,'top'));
    graphics.push(line(x,-2000,x,-9000));
  }
  for(const [i,turn] of sliders.entries()) {
    const x=-6000+4000*turn;
    pins.push(pin(pins.length+1,'SLIDER'+(i+1),x,-9000,'top'));
    graphics.push(line(x,-9000,x,-2000),line(x,-2000,x-1000,-3000),line(x,-2000,x+1000,-3000));
  }
  return {id:'inductor.'+id,prefix:'L',name,group:'Индуктивности',value:'10мкГн',
    keywords:'дроссель катушка индуктивности',refs:['ГОСТ 2.723-68, табл. 1 и 2. Проектная компоновка, форма II'],
    pins,graphics};
}

// Choke profiles in the Python catalogue share the corresponding winding
// geometry. Expose one searchable item per drawing instead of duplicate IDs.
export const passive:LibraryEntry[]=[
  ...resistive,...capacitive,
  winding({id:'air_core',name:'Катушка без магнитопровода'}),
  winding({id:'ferromagnetic',name:'Дроссель с ферромагнитным сердечником',core:'iron'}),
  winding({id:'ferrite',name:'Дроссель с ферритовым сердечником',core:'ferrite'}),
  winding({id:'gapped_core',name:'Дроссель с воздушным зазором',core:'gap'}),
  winding({id:'magnetodielectric',name:'Катушка с магнитодиэлектриком',core:'powder'}),
  winding({id:'trim_magnetodielectric',name:'Катушка с подстройкой магнитодиэлектриком',core:'powder',adjust:true}),
  winding({id:'trim_copper',name:'Катушка с медным подстроечником',core:'copper',adjust:true}),
  winding({id:'variable',name:'Катушка переменной индуктивности',adjust:true}),
  winding({id:'tapped',name:'Катушка с отводом',taps:[1]}),
  winding({id:'double_tapped',name:'Катушка с двумя отводами',taps:[0,3]}),
  winding({id:'sliding_contact',name:'Катушка со скользящим контактом',sliders:[1]}),
  winding({id:'double_sliding',name:'Катушка с двумя скользящими контактами',sliders:[0,3]})
];
