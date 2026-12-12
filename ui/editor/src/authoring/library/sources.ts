import type {LibraryEntry} from './types';
import type {ElectricalType, PointUm, Primitive} from '../../model/contract';

/**
 * DRAFT. Figures checked against https://helpeng.ru/public/normdoc/eskd/
 * gost_2.768-90.pdf, gost_2.732-68.pdf, gost_2.729-68.pdf, gost_2.722-68.pdf.
 * Reference prefixes follow ГОСТ 2.710-81, appendix 1. Drawing proportions
 * and lead lengths are editorial unless dimensioned in the cited figures.
 * The pin numbers below identify functional terminals, never package pads.
 */
type Pin=LibraryEntry['pins'][number];
const pin=(n:number,name:string,x:number,y:number,side:Pin['side'],electrical_type:ElectricalType):Pin=>
  ({physical_pin_number:String(n),name,at_um:[x,y],side,electrical_type});
const line=(x:number,y:number,x2:number,y2:number,stroke_um=300):Primitive=>
  ({kind:'line',points_um:[[x,y],[x2,y2]],stroke_um});
const poly=(...points_um:PointUm[]):Primitive=>({kind:'polyline',points_um,stroke_um:300});
const leads=(edge:number)=>[line(-8000,0,-edge,0),line(8000,0,edge,0)];
const pair=(type:ElectricalType,a:string,b:string)=>[
  pin(1,a,-8000,0,'left',type),pin(2,b,8000,0,'right',type)
];

// ProjectV2 represents arcs with line segments. Insert exact lead junctions
// at the two off-axis abscissae of cylinders and circular envelopes.
function crown(r:number,y:number,sign:number,leadX=0):PointUm[]{
  const angles=Array.from({length:17},(_,i)=>Math.PI*i/16);
  if(leadX){
    const a=Math.acos(leadX/r);
    angles.push(a,Math.PI-a);
    angles.sort((a,b)=>a-b);
  }
  // Canonicalize signed zero so a JSON round trip preserves exact coordinates.
  const um=(n:number)=>Math.round(n)+0;
  return angles.map(a=>[um(r*Math.cos(a)),um(y+sign*r*Math.sin(a))]);
}
function envelope(r:number,leadX=0,h=0):Primitive{
  const top=crown(r,-h,-1,leadX),bottom=crown(r,h,1,leadX).reverse();
  return h ? poly(...top,...bottom,top[0]) : poly(...top,...bottom.slice(1));
}
const cross=(x:number,y:number,r:number)=>[
  line(x-r,y-r,x+r,y+r),line(x-r,y+r,x+r,y-r)
];

function battery(kind:'cell'|'battery'|'tapped'):LibraryEntry {
  const single=kind==='cell', tapped=kind==='tapped';
  const pins=pair('power_output','−','+');
  const graphics=leads(single?1000:5000);
  for(const x of single?[0]:[-4000,0,4000]){
    graphics.push(line(x-1000,-2000,x-1000,2000,600),line(x+1000,-4000,x+1000,4000));
  }
  if(tapped){
    for(const [index,x] of [-3000,1000].entries()){
      pins.push(pin(index+3,'Отвод '+(index+1),x,-8000,'top','power_output'));
      graphics.push(line(x,-8000,x,-4000));
    }
  }
  // The optional polarity mark is placed beside the long, positive plate.
  const plus=single?2800:6800;
  graphics.push(line(plus-700,-2700,plus+700,-2700),line(plus,-3400,plus,-2000));
  return {id:'source.'+kind,prefix:single?'G':'GB',group:'Источники',
    name:single?'Гальванический элемент':tapped?'Батарея с двумя отводами':'Батарея гальванических элементов',
    value:'',keywords:'питание аккумулятор battery DC',
    refs:['ГОСТ 2.768-90, табл. 1, поз. '+(single?1:tapped?3:2)],pins,graphics};
}

function thermal(heated:boolean):LibraryEntry {
  const pins=[pin(1,'ТЭДС −',-2500,-8000,'top','output'),pin(2,'ТЭДС +',2500,-8000,'top','output')];
  const apex=heated?-1000:4000;
  const graphics=[poly([-2500,-8000],[-2500,apex-5000],[0,apex],[2500,apex-5000],[2500,-8000])];
  if(heated){
    // Isolated heater. Do not join the arch to the thermocouple junction.
    pins.push(pin(3,'Нагреватель 1',-2500,8000,'bottom','passive'),
      pin(4,'Нагреватель 2',2500,8000,'bottom','passive'));
    graphics.push(poly([2500,8000],...crown(2500,3000,-1),[-2500,8000]));
  }
  return {id:heated?'converter.thermal_indirect':'sensor.thermocouple',prefix:heated?'B':'BK',
    group:'Измерение',value:'',name:heated?'Термопреобразователь с бесконтактным нагревом':'Термопара',
    keywords:'термоэлемент термоэлектрический датчик температуры',
    refs:['ГОСТ 2.768-90, табл. 2, поз. '+(heated?4:1)],pins,graphics};
}

// ГОСТ 2.732-68, §4 gives a 6–8 mm incandescent bulb. Use 8 mm.
function lamp(flashing:boolean):LibraryEntry {
  const graphics=[...leads(4000),envelope(4000),...cross(0,0,2828)];
  if(flashing)graphics.push(poly([-4000,-5000],[-2000,-5000],[-2000,-6800],
    [2000,-6800],[2000,-5000],[4000,-5000]));
  return {id:flashing?'lamp.flashing':'lamp.incandescent',prefix:flashing?'HL':'EL',
    name:flashing?'Лампа с импульсной сигнализацией':'Лампа накаливания',group:'Нагрузки',
    value:'',keywords:'освещение индикация свет',pins:pair('passive','1','2'),
    refs:['ГОСТ 2.732-68, табл. 2, поз. '+(flashing?'1а':'1')],graphics};
}

function multiLamp(discharge:boolean,count:2|3|4):LibraryEntry {
  const r=discharge?3000:4000,h=discharge?2000:0;
  const graphics=[envelope(r,count>2?1000:0,h)];
  const pins:Pin[]=[];
  const add=(x:number,top:boolean,label:string)=>{
    const dir=top?-1:1;
    const edge=h+Math.round(Math.sqrt(r*r-x*x));
    pins.push(pin(pins.length+1,label,x,dir*8000,top?'top':'bottom','passive'));
    graphics.push(line(x,dir*8000,x,dir*edge));
  };
  if(count===2)add(0,true,'Электрод 1');
  else {add(-1000,true,'1a');add(1000,true,'1b');}
  if(count===4){add(-1000,false,'2a');add(1000,false,'2b');}
  else add(0,false,count===3?'Общий':'Электрод 2');
  if(discharge){
    graphics.push(...cross(0,0,1000),line(1880,-150,1880,150,850));
  }else graphics.push(...cross(0,-2873,1000),...cross(0,2873,1000));
  return {id:'lamp.'+(discharge?'discharge':'dual')+'_'+count,prefix:'EL',group:'Нагрузки',
    name:(discharge?'Газоразрядная лампа':'Двухнитевая лампа накаливания')+' ('+count+' выв.)',
    value:'',keywords:'освещение свет',pins,graphics,
    refs:['ГОСТ 2.732-68, табл. 2, поз. '+(discharge?'3':'2')+(count===4?'б':'а')]};
}

// Marks inside instruments are strokes, not editable values or contacts.
function meter(id:string,prefix:string,name:string,item:string,mark:Primitive[],keywords:string):LibraryEntry {
  const frame:Primitive=id==='oscillograph'?
    {kind:'rect',points_um:[[-4000,-4000],[4000,4000]],stroke_um:300}:envelope(4000);
  return {id:'meter.'+id,prefix,name,group:'Измерение',value:'',keywords,
    refs:['ГОСТ 2.729-68, таблица, '+item],pins:pair('input','Вход','Общий'),
    graphics:[...leads(4000),frame,...mark]};
}
const trace=()=>[poly([-2600,1250],[-400,-1300],[900,1300],[2400,-1100])];
const instruments:LibraryEntry[]=[
  meter('ammeter','PA','Амперметр','поз. 1, подп. а, прим. 2, подп. а',[
    poly([-1600,2000],[0,-2100],[1600,2000]),line(-1050,600,1050,600)
  ],'сила тока A'),
  meter('voltmeter','PV','Вольтметр','поз. 1, подп. а, прим. 2, подп. б',[
    poly([-1600,-2000],[0,2000],[1600,-2000])
  ],'напряжение V'),
  meter('ohmmeter','PR','Омметр','поз. 1, подп. а, прим. 2, подп. м',[
    poly([-2000,1500],[-700,1500],[-700,1150],[-1500,250],[-1500,-700],
      [-1000,-1500],[0,-1800],[1000,-1500],[1500,-700],[1500,250],[700,1150],
      [700,1500],[2000,1500])
  ],'сопротивление Ω'),
  meter('frequency','PF','Частотомер','поз. 1, подп. а, прим. 2, подп. о',[
    line(-2200,-1700,-2200,1700),line(-500,-1700,-500,1700),line(-2200,0,-500,0),
    poly([500,-600],[2200,-600],[500,1700],[2200,1700])
  ],'частота Hz Гц'),
  meter('polarity','P','Индикатор полярности','поз. 1, подп. а, прим. 2, подп. х',[
    line(-1600,-500,1600,-500),line(0,-2100,0,1100),line(-1600,1900,1600,1900)
  ],'полярность ±'),
  meter('galvanometer','P','Гальванометр','поз. 2',[
    line(0,2600,0,-2600),poly([-700,-400],[0,-2600],[700,-400])
  ],'измеритель тока'),
  meter('oscilloscope','P','Осциллоскоп','поз. 4',trace(),'осциллограмма сигнал'),
  meter('oscillograph','PS','Осциллограф','поз. 5',trace(),'регистратор сигнал')
];

function machine(kind:'dc'|'ac'|'delta'|'generator'):LibraryEntry {
  const generator=kind==='generator',three=generator||kind==='delta';
  const graphics=[envelope(5000,2000)];
  const pins=(three?[-2000,0,2000]:[-2000,2000]).map((x,i)=>{
    graphics.push(line(x,-8000,x,-Math.round(Math.sqrt(5000**2-x*x))));
    const names=three?['U','V','W']:kind==='dc'?['+','−']:['L','N'];
    return pin(i+1,names[i],x,-8000,'top',generator?'power_output':'power_input');
  });
  const ac=poly([-1700,1800],[-1300,1250],[-800,1150],[800,2300],[1300,2200],[1700,1650]);
  if(generator){
    graphics.push(poly([1400,-2000],[900,-2700],[-800,-2700],[-1450,-2050],[-1450,-400],
      [-800,150],[900,150],[1400,-350],[1400,-1200],[250,-1200]),
      poly([-2700,1000],[-1500,1000],[-2200,1700],[-1600,1800],[-1500,2400],[-2000,2800],[-2700,2600]),
      poly(...ac.points_um.map(([x,y]):PointUm=>[x+900,y])));
  }else{
    graphics.push(poly([-1650,150],[-1650,-2700],[0,-800],[1650,-2700],[1650,150]));
    if(kind==='dc')graphics.push(line(-1500,1800,1500,1800));
    else if(kind==='delta')graphics.push(poly([0,850],[1300,3000],[-1300,3000],[0,850]));
    else graphics.push(poly([-2400,1900],[-1800,1100],[-1800,2600]),poly(...ac.points_um.map(([x,y]):PointUm=>[x+700,y])));
  }
  const names={dc:'Электродвигатель постоянного тока',ac:'Асинхронный однофазный двигатель',
    delta:'Асинхронный трёхфазный двигатель (треугольник)',generator:'Трёхфазный генератор'};
  const ref=kind==='ac'?'табл. 2, поз. 22':kind==='delta'?'табл. 2, поз. 21':'табл. 1, поз. 13';
  return {id:generator?'generator.ac_three':'motor.'+kind,prefix:generator?'G':'M',
    name:names[kind],group:'Электромашины',value:'',keywords:generator?'источник 3~':'мотор',
    refs:['ГОСТ 2.722-68, '+ref],pins,graphics};
}

export const sources:LibraryEntry[]=[
  battery('cell'),battery('battery'),battery('tapped'),thermal(false),thermal(true),
  lamp(false),lamp(true),multiLamp(false,3),multiLamp(false,4),multiLamp(true,2),multiLamp(true,4),
  ...instruments,machine('dc'),machine('ac'),machine('delta'),machine('generator')
];
