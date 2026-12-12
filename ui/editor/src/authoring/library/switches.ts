import type {LibraryEntry} from './types';
import type {PointUm, Primitive} from '../../model/contract';

/** DRAFT. ГОСТ 2.755-87, https://helpeng.ru/public/normdoc/eskd/gost_2.755-87.pdf
 * pp. 2, 4–7, 10–11, 14. See docs/standards/issue-27-next-families.md.
 * Scale and pin numbers are project conventions. Blade positions show the
 * unactuated state. Neither touching strokes nor mechanical links create Nets.
 * No assumed package, pinout, automatic pairing or switching simulation.
 */
type Pin=LibraryEntry['pins'][number];
const pin=(number:number|string,name:string,x:number,y:number,side:Pin['side']):Pin=>
  ({physical_pin_number:String(number),name,at_um:[x,y],side,electrical_type:'passive'});
const line=(x:number,y:number,u:number,v:number):Primitive=>
  ({kind:'line',points_um:[[x,y],[u,v]],stroke_um:300});
const poly=(...points_um:PointUm[]):Primitive=>({kind:'polyline',points_um,stroke_um:300});
function ring(x:number,y:number,r=800):Primitive {
  const d=Math.round(r/Math.SQRT2);
  return poly([x+r,y],[x+d,y+d],[x,y+r],[x-d,y+d],[x-r,y],
    [x-d,y-d],[x,y-r],[x+d,y-d],[x+r,y]);
}
function entry(id:string,prefix:string,name:string,value:string,figure:string,
  pins:Pin[],graphics:Primitive[],keywords:string,group='Коммутация'):LibraryEntry{
  return {id,prefix,name,value,group,keywords,pins,graphics,
    refs:['ГОСТ 2.755-87, '+figure]};
}

const pair=(closed:boolean,x=0,n=1)=>[
  pin(n,'COM',x,8000,'bottom'),pin(n+1,closed?'NC':'NO',x,-8000,'top')
];
const blade=(closed:boolean,x=0)=>poly([x,8000],[x,3000],[x+(closed?3600:-3600),-3000]);
const fixed=(closed:boolean,x=0)=>closed
  ?poly([x,-8000],[x,-2000],[4000+x,-2000])
  :line(x,-8000,x,-3000);
const changePins=(x=0)=>[
  pin(1,'COM',x+3000,8000,'bottom'),pin(2,'NC',x-3000,-8000,'top'),
  pin(3,'NO',x+3000,-8000,'top')
];
const changeContact=(x=0)=>[
  poly([x-3000,-8000],[x-3000,-2000],[x+1000,-2000]),
  line(x+3000,-8000,x+3000,-3000),blade(false,x+3000)
];
const neutralPins=[
  pin(1,'COM',0,8000,'bottom'),pin(2,'I',-3000,-8000,'top'),pin(3,'II',3000,-8000,'top')
];
function contact(closed:boolean,mode:'basic'|'return'|'retained'|'limit'):LibraryEntry{
  const suffix=closed?'nc':'no';
  const type=closed?'НЗ':'НО';
  const digits=closed?2:1;
  const keywords=closed?'NC нормально замкнутый размыкающий':'NO нормально разомкнутый замыкающий';
  const ink=[blade(closed),fixed(closed)];
  const title=closed?'Контакт размыкающий':'Контакт замыкающий';
  if(mode==='basic')return entry('contact.'+suffix,'SA',title,type,
    'п. 1.3, поз. '+digits+'; прил., табл. 10, поз. 1('+digits+')',pair(closed),ink,keywords);
  if(mode==='limit'){
    ink.push(closed?poly([1800,0],[300,-900],[300,2500])
      :poly([-1800,0],[-3300,900],[-300,2500]));
    return entry('switch.limit_'+suffix,'SQ','Концевой выключатель, '+type,type,
      'табл. 2, поз. 13('+digits+')',pair(closed),ink,keywords+' путевой');
  }
  if(mode==='return'){
    ink.push(closed?poly([4000,-2000],[5700,-3000],[5700,-1000],[4000,-2000])
      :poly([0,-3000],[0,-1000],[-1700,-2000],[0,-3000]));
  }else{
    ink.push(closed?ring(4800,-2000):ring(0,-2200));
  }
  return entry('contact.'+mode+'_'+suffix,'SA',
    title+(mode==='return'?' с самовозвратом':' без самовозврата'),type,
    'табл. 2, поз. '+(mode==='return'?7:6)+'('+digits+')',pair(closed),ink,
    keywords+(mode==='return'?' возврат':' фиксация'));
}

type PowerType='switch'|'isolator'|'switch_disconnector';
function power(kind:PowerType,triple:boolean):LibraryEntry{
  const [name,number,multi]=({
    switch:['Выключатель',10,1],
    isolator:['Разъединитель',11,4],
    switch_disconnector:['Выключатель-разъединитель',12,5]
  } as const)[kind];
  const pins:Pin[]=[],ink:Primitive[]=[];
  for(const [i,x] of (triple?[-7000,0,7000]:[0]).entries()){
    pins.push(pin(i*2+1,'L'+(i+1),x,-8000,'top'),pin(i*2+2,'T'+(i+1),x,8000,'bottom'));
    ink.push(blade(false,x),fixed(false,x));
    if(kind==='switch'){
      ink.push(line(x-1000,-4000,x+1000,-2000),line(x-1000,-2000,x+1000,-4000));
    }else{
      ink.push(line(x-1600,-3000,x+1600,-3000));
      if(kind==='switch_disconnector')ink.push(ring(x,-2200));
    }
  }
  if(triple)for(const y of [-500,500]){
    const x=-1800+y*0.6;
    ink.push(line(x-7000,y,x+7000,y));
  }
  return entry('switch.'+kind+(triple?'_3p':'_1p'),kind==='switch'?'Q':'QS',
    name+(triple?' трёхполюсный':' однополюсный'),triple?'3P':'1P',
    triple?'табл. 3, поз. '+multi+(kind==='switch'?'(2)':''):'табл. 2, поз. '+number,
    pins,ink,'силовой коммутационный аппарат');
}

function relay(changeover:boolean):LibraryEntry{
  const x=changeover?6000:10000;
  const pins=changeover?changePins(-6000):[-9000,-3000,3000].flatMap((a,i)=>pair(false,a,2*i+1));
  pins.push(pin('A1','Катушка A1',x,-8000,'top'),pin('A2','Катушка A2',x,8000,'bottom'));
  const ink=changeover?changeContact(-6000)
    :[-9000,-3000,3000].flatMap(a=>[fixed(false,a),blade(false,a)]);
  ink.push({kind:'rect',points_um:[[x-4000,-2000],[x+4000,2000]],stroke_um:300},
    line(x,-8000,x,-2000),line(x,2000,x,8000));
  // Dashed mechanical actuator through each movable blade and up to the coil.
  const start=changeover?-4800:-10800;
  for(let a=start;a<x-4000;a+=3000)ink.push(line(a,0,Math.min(x-4000,a+1800),0));
  return entry(changeover?'relay.changeover':'relay.triple_no','K',
    changeover?'Реле с переключающим контактом':'Реле с тремя замыкающими контактами',
    changeover?'1CO':'3НО',changeover?'табл. 3, поз. 7 и п. 1.3(3), адаптация':'табл. 3, поз. 7',
    pins,ink,'электромагнитный выключатель обмотка катушка реле relay','Реле');
}

function connector(plug:boolean):LibraryEntry{
  const pins:Pin[]=[],ink:Primitive[]=[];
  const sign=plug?-1:1;
  for(const [index,y] of [-7500,-2500,2500,7500].entries()){
    pins.push(pin(index+1,(plug?'Штырь ':'Гнездо ')+(index+1),sign*8000,y,plug?'left':'right'));
    ink.push(line(sign*8000,y,2000,y),poly([0,y-1800],[2000,y],[0,y+1800]));
  }
  for(const x of [4000,5000])ink.push(line(sign*x,-7500,sign*x,7500));
  return entry(plug?'connector.plug_4':'connector.socket_4',plug?'XP':'XS',
    plug?'Вилка четырёхконтактная':'Розетка четырёхконтактная','4P',
    'табл. 6, поз. '+(plug?3:4),pins,ink,'разъём разъем соединитель 4 pin header','Соединители');
}

const positions=[-10000,-6000,-2000,2000,6000,10000];
export const switches:LibraryEntry[]=[
  contact(false,'basic'),contact(true,'basic'),
  entry('contact.changeover','SA','Переключающий контакт','1CO',
    'п. 1.3(3); прил., табл. 10, поз. 1(3)',changePins(),changeContact(),'переключатель SPDT COM NC NO'),
  entry('contact.center_off','SA','Переключатель с нейтральным положением','I–0–II',
    'п. 1.3(4)',neutralPins,[fixed(false,-3000),fixed(false,3000),
      line(0,-3000,0,2200),ring(0,3000),line(0,3800,0,8000)],'трёхпозиционный SPDT ON OFF ON'),
  contact(false,'return'),contact(true,'return'),contact(false,'retained'),contact(true,'retained'),
  power('switch',false),power('isolator',false),power('switch_disconnector',false),
  power('switch',true),power('isolator',true),power('switch_disconnector',true),
  contact(false,'limit'),contact(true,'limit'),
  entry('switch.limit_dual','SQ','Концевой выключатель с двумя цепями','НО + НЗ',
    'табл. 3, поз. 8',[...pair(true,-6000),...pair(false,6000,3)],
    [fixed(true,-6000),blade(true,-6000),fixed(false,6000),blade(false,6000),
      poly([-5400,2000],[-6000,-500],[-3900,-500],[-5400,2000]),
      poly([5400,2000],[6000,-500],[3900,-500],[5400,2000]),
      line(-4200,0,-2700,0),line(-1000,0,1000,0),line(2700,0,4200,0)],'путевой NO NC'),
  entry('switch.push_latching','SB','Кнопка с фиксацией и повторным нажатием','НО',
    'табл. 3, поз. 3(2)',pair(false),[blade(false),fixed(false),ring(0,-2200),
      poly([-8900,-1900],[-10000,-1900],[-10000,1900],[-8900,1900]),
      line(-10000,0,-8900,0),poly([-8100,0],[-7700,0],[-6400,1200],[-5100,0],[-4500,0]),
      line(-3600,0,-1800,0)],'кнопочный выключатель без самовозврата push button'),
  entry('switch.manual','SA','Выключатель с ручным приводом','НО',
    'табл. 3, поз. 6',pair(false),[blade(false),fixed(false),ring(0,-2200),
      line(-8000,-1800,-8000,1800),line(-8000,0,-6500,0),line(-5600,0,-4100,0),
      line(-3200,0,-1800,0)],'ручной тумблер'),
  relay(false),relay(true),
  entry('switch.selector_6','SA','Переключатель на шесть положений','1P6T',
    'табл. 4, поз. 1',[pin(1,'COM',-14000,8000,'bottom'),
      ...positions.map((x,i)=>pin(i+2,'Позиция '+(i+1),x,-8000,'top'))],
    [...positions.map(x=>line(x,-8000,x,-2500)),poly([-14000,8000],[-14000,3000],[10000,3000]),
      line(-10000,-500,-10000,5000)],'галетный многопозиционный селектор SP6T'),
  connector(true),connector(false),
  entry('jumper.disconnect','X','Коммутационная перемычка на размыкание','2P',
    'табл. 6, поз. 8(1)',[pin(1,'1',-8000,0,'left'),pin(2,'2',8000,0,'right')],
    [line(-8000,0,-4000,0),line(4000,0,8000,0),line(-2200,0,2200,0),
      ...[-4000,-2200,2200,4000].map(x=>{
        const offset=x<0?1500:-1500;
        return poly([x+offset,-1600],[x,0],[x+offset,1600]);
      })],'джампер jumper разъёмная перемычка','Соединители')
];
