import type {LibraryEntry} from './types';
import type {PointUm, Primitive, SymbolPin} from '../../model/contract';

/**
 * DRAFT. ГОСТ 2.730-73, tables 5–10 (May 2002 edition, amendments 1–4).
 * See docs/standards/issue-91-cycle7-electronics-cards.json and the figures
 * at https://www.cad.dp.ua/gost/files/GOST2.730-73.pdf, pp. 3–8.
 * Names, diode dimensions and B/C/E, G/D/S, A/K ordering follow the
 * src/gost_schematic/catalog families. Geometry adapted to the editor grid.
 * Coordinates are editorial, pin numbers denote functional terminals only.
 */
const pin=(n:number,name:string,x:number,y:number,side:SymbolPin['side'])=>({
  physical_pin_number:String(n),name,at_um:[x,y] as PointUm,side
});
const path=(...points_um:PointUm[]):Primitive=>({
  kind:points_um.length===2?'line':'polyline',points_um,stroke_um:300
});
const standard=(figure:string)=>[
  'ГОСТ 2.730-73, '+figure,
  'Черновик. Размеры проектные. Номера выводов условные, без привязки к корпусу.'
];

function twoEnds(left='A',right='K'){
  return [pin(1,left,-10000,0,'left'),pin(2,right,10000,0,'right')];
}

function diode(id:string,name:string,position:string,graphics:Primitive[],
               pins=twoEnds(),keywords=''):LibraryEntry{
  return {id:'diode.'+id,name,group:'Диоды',prefix:'VD',value:'',keywords,
    refs:standard('табл. 5, поз. '+position),pins,graphics};
}

// The line through the triangle is symbol ink. Only the two external contacts
// belong to the wiring graph. A varicap has a gap before the second plate.
const axis=()=>path([-10000,0],[10000,0]);
const triangle=()=>path([-2500,-3000],[2500,0],[-2500,3000],[-2500,-3000]);
const cathode=()=>path([2500,-3300],[2500,3300]);
const ordinary=()=>[axis(),triangle(),cathode()];
function antiparallel():Primitive[]{
  return [
    path([-10000,0],[-2500,0]),path([2500,0],[10000,0]),
    path([-2500,-5500],[-2500,5500],[2500,2750],[-2500,0]),
    path([2500,5500],[2500,-5500],[-2500,-2750],[2500,0])
  ];
}

const diodes:LibraryEntry[]=[
  diode('general','Диод','1',ordinary(),twoEnds(),'выпрямительный'),
  diode('schottky','Диод Шоттки','9',[
    axis(),triangle(),path([4200,-1800],[4200,-3300],[2500,-3300],
      [2500,3300],[800,3300],[800,1800])
  ]),
  diode('zener','Стабилитрон','4а',[
    axis(),triangle(),path([2500,-3300],[2500,3300],[800,3300])
  ],twoEnds(),'диод Зенера'),
  diode('varicap','Варикап','6',[
    path([-10000,0],[2500,0]),triangle(),cathode(),
    path([5000,-3300],[5000,3300]),path([5000,0],[10000,0])
  ],twoEnds(),'ёмкостный диод'),
  diode('tunnel','Туннельный диод','2',[
    axis(),triangle(),path([800,-3300],[2500,-3300],[2500,3300],[800,3300])
  ]),
  diode('backward','Обращённый диод','3',[
    axis(),triangle(),cathode(),
    path([1100,-3300],[3900,-3300]),path([1100,3300],[3900,3300])
  ]),
  diode('bidirectional','Двунаправленный диод','7',antiparallel(),twoEnds('T1','T2')),
  diode('bidirectional_zener','Двунаправленный стабилитрон','4б',[
    axis(),path([-5000,-3000],[0,0],[-5000,3000],[-5000,-3000]),
    path([5000,-3000],[0,0],[5000,3000],[5000,-3000]),
    path([1800,-3300],[0,-3300],[0,3300],[-1800,3300])
  ],twoEnds('T1','T2'),'двусторонний')
];

function bipolar(npn:boolean):LibraryEntry{
  const polarity=npn?'NPN':'PNP';
  return {
    id:'transistor.bjt_'+polarity.toLowerCase(),name:'Биполярный транзистор '+polarity,
    prefix:'VT',group:'Транзисторы',value:'',keywords:'BJT',
    // 7/1б has a screen terminal. The ordinary three-terminal NPN is derived
    // from the N-emitter convention and is not the screened example.
    refs:standard(npn?'табл. 1, поз. 2, производное обозначение NPN без экрана':'табл. 7, поз. 1а'),
    pins:[pin(1,'B',-11000,0,'left'),pin(2,'C',9000,-10000,'top'),pin(3,'E',9000,10000,'bottom')],
    graphics:[
      path([-11000,0],[-2000,0]),path([-2000,-3000],[-2000,3000]),
      path([9000,-10000],[-2000,-2000]),path([-2000,2000],[9000,10000]),
      npn?path([4250,7500],[6250,8000],[5000,6400])
         :path([1000,2700],[-625,3000],[300,4400])
    ]
  };
}

function fieldEffect(type:'jfet'|'mosfet_enh'|'mosfet_dep',n:boolean):LibraryEntry{
  const channel=n?'N':'P';
  const junction=type==='jfet';
  const enhanced=type==='mosfet_enh';
  const mode=enhanced?'индуцированный':'встроенный';
  const figure=junction?(n?'1':'2'):enhanced?(n?'3б':'3а'):(n?'3г':'3в');
  const id=(junction?'jfet_':'mosfet_')+channel.toLowerCase()+
    (junction?'':enhanced?'_enh':'_dep');
  // G is aligned with S. D and S terminate on opposite channel branches.
  const graphics:Primitive[]=[
    path([-4000,0],[-4000,9000]),path([4000,0],[4000,9000])
  ];
  if(junction){
    graphics.push(path([-7000,0],[7000,0]),path([-4000,-9000],[-4000,0]),
      n?path([-5000,-2800],[-4000,0],[-3000,-2800])
       :path([-5000,-3500],[-4000,-6300],[-3000,-3500]));
  }else{
    graphics.push(path([-4000,-9000],[-4000,-2000],[800,-2000]));
    if(enhanced){
      graphics.push(path([-7000,0],[-2400,0]),path([-1200,0],[1200,0]),path([2400,0],[7000,0]));
    }else{
      graphics.push(path([-7000,0],[7000,0]));
    }
    graphics.push(path([0,0],[0,5200]),
      n?path([-1000,2800],[0,0],[1000,2800]):path([-1000,2400],[0,5200],[1000,2400]));
  }
  return {
    id:'transistor.'+id,group:'Транзисторы',prefix:'VT',value:'',
    name:junction?'JFET с '+channel+'-каналом':'MOSFET, '+mode+' '+channel+'-канал',
    keywords:junction?'полевой транзистор управляющий p-n переход':
      'полевой транзистор МОП МДП изолированный затвор '+(enhanced?'обогащение':'обеднение'),
    refs:standard('табл. 8, поз. '+figure),
    pins:[pin(1,'G',-4000,-9000,'top'),pin(2,'D',4000,9000,'bottom'),
      pin(3,'S',-4000,9000,'bottom')],graphics
  };
}

function thyristor(id:string,name:string,position:string,gate:Primitive,gateX:number,
                   symmetric=false):LibraryEntry{
  const terminals=symmetric?twoEnds('MT1','MT2'):twoEnds();
  return {id:'thyristor.'+id,name,prefix:'VS',group:'Тиристоры',value:'',
    keywords:symmetric?'симметричный тиристор TRIAC':'триодный тиристор SCR',
    refs:standard('табл. 6, поз. '+position),
    pins:[...terminals,pin(3,'G',gateX,10000,'bottom')],
    graphics:[...(symmetric?antiparallel():ordinary()),gate]};
}

// Incoming and outgoing optical arrows are never additional physical pins.
function light(out:boolean):Primitive[]{
  return out?[
    path([2000,-7000],[5000,-10000]),path([3400,-9900],[5000,-10000],[4900,-8400]),
    path([5000,-5500],[8000,-8500]),path([6400,-8400],[8000,-8500],[7900,-6900])
  ]:[
    path([-7000,-10000],[-4000,-7000]),path([-5600,-6900],[-4000,-7000],[-4100,-8600]),
    path([-5000,-12000],[-2000,-9000]),path([-3600,-8900],[-2000,-9000],[-2100,-10600])
  ];
}

const optical='Оптоэлектроника';
function coupler(transistor:boolean):LibraryEntry{
  // Closed capsule, straight optical path and two isolated vertical devices.
  const arc=(sign:number)=>Array.from({length:17},(_,i):PointUm=>{
    const a=sign*Math.PI*(i/16-.5);
    return [sign*Math.round(7000+5000*Math.cos(a)),Math.round(5000*Math.sin(a)) + 0];
  });
  const emitter=(x:number)=>[
    path([x,-10000],[x,10000]),
    path([x-2400,-2000],[x+2400,-2000],[x,2000],[x-2400,-2000]),
    path([x-2400,2000],[x+2400,2000])
  ];
  const output=transistor?[
    path([5000,-3200],[5000,3200]),
    path([9000,-10000],[9000,-4582],[5000,-1800]),
    path([5000,1800],[9000,4582],[9000,10000]),
    path([6450,4300],[8100,3956],[7400,2410])
  ]:emitter(7000);
  const x=transistor?9000:7000;
  return {
    id:transistor?'optocoupler.transistor_no_base':'optocoupler.diode_diode',
    name:transistor?'Транзисторный оптрон без вывода базы':'Диодный оптрон',
    prefix:'U',group:optical,keywords:'оптопара оптическая развязка',value:'',
    refs:standard('табл. 10, поз. '+(transistor?'5б':'1')),
    pins:[pin(1,'LED_A',-7000,-10000,'top'),pin(2,'LED_K',-7000,10000,'bottom'),
      pin(3,transistor?'C':'PHOTO_A',x,-10000,'top'),pin(4,transistor?'E':'PHOTO_K',x,10000,'bottom')],
    graphics:[
      path(...arc(1),...arc(-1),[7000,-5000]),...emitter(-7000),...output,
      ...[-1200,1200].flatMap(y=>[
        path([-3100,y],[3100,y]),path([1200,y-700],[3100,y],[1200,y+700])
      ])
    ]
  };
}

export const semiconductors:LibraryEntry[]=[
  ...diodes,
  bipolar(true),bipolar(false),
  fieldEffect('jfet',true),fieldEffect('jfet',false),
  fieldEffect('mosfet_enh',true),fieldEffect('mosfet_enh',false),
  fieldEffect('mosfet_dep',true),fieldEffect('mosfet_dep',false),
  thyristor('scr_general','Тиристор триодный','4',path([0,1500],[0,10000]),0),
  thyristor('scr_anode_gate','Тиристор с управлением по аноду','5',
    path([-2500,0],[-7500,3000],[-7500,10000]),-7500),
  thyristor('scr_cathode_gate','Тиристор с управлением по катоду','5',
    path([2500,3300],[7500,6300],[7500,10000]),7500),
  thyristor('triac','Симистор','8',path([-2500,4400],[-7500,7300],[-7500,10000]),-7500,true),
  {id:'diode.led',name:'Светодиод',prefix:'VD',group:optical,value:'',keywords:'LED',
    refs:standard('табл. 5, поз. 10'),pins:twoEnds(),graphics:[...ordinary(),...light(true)]},
  {id:'diode.photodiode',name:'Фотодиод',prefix:'VD',group:optical,value:'',
    refs:standard('табл. 9, поз. 2'),pins:twoEnds(),graphics:[...ordinary(),...light(false)]},
  {id:'photo.phototransistor_npn',name:'Фототранзистор NPN',prefix:'VT',group:optical,value:'',
    refs:standard('табл. 9, поз. 4б'),
    pins:[pin(1,'C',8000,10000,'bottom'),pin(2,'E',8000,-10000,'top')],
    graphics:[
      path([-1000,-4500],[-1000,4500]),path([-1000,-2500],[8000,-7500],[8000,-10000]),
      path([-1000,2500],[8000,7500],[8000,10000]),path([3600,-6500],[6200,-6500],[4800,-4300]),
      ...light(false)
    ]},
  coupler(false),coupler(true)
];
