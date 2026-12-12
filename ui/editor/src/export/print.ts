import type {PointUm} from '../model/contract';

// Print a static SVG image at its physical dimensions. Never insert project
// strings as markup in the editor document.
export async function printSheet(svg:string,[width,height]:PointUm){
  if(document.querySelector('#print-sheet'))return;
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0))throw Error('INVALID_PAPER');
  const img=document.createElement('img');
  const style=document.createElement('style');
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));
  style.media='print';
  style.textContent=`@page{size:${width/1000}mm ${height/1000}mm;margin:0}
    html,body{margin:0!important;padding:0!important;height:auto!important;overflow:visible!important}
    body>*:not(#print-sheet){display:none!important}
    #print-sheet{display:block!important;width:${width/1000}mm;height:${height/1000}mm}`;
  img.id='print-sheet';
  img.style.display='none';
  img.src=url;
  document.head.append(style);
  document.body.append(img);
  try{
    await img.decode();
    window.print();
  }finally{
    img.remove();style.remove();URL.revokeObjectURL(url);
  }
}
