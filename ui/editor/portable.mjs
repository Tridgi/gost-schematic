// Bundle a Vite production build for file://, including both signed demo inputs.
import {readFileSync, writeFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';

const read=path=>readFileSync('dist/'+path,'utf8');
let page=read('index.html');
const js=/<script type="module" crossorigin src="\/(assets\/[^"]+\.js)"><\/script>/;
const css=/<link rel="stylesheet" crossorigin href="\/(assets\/[^"]+\.css)">/;
const script=page.match(js),style=page.match(css);
assert(script&&style,'Run npm run build first and check Vite output format');
let code=read(script[1]);
for(const kind of ['gscad','wiring']){
  const path='fixtures/tl494-source-e695-v2.'+kind+'.json';
  assert(code.includes('/'+path),'Missing demo URL for '+kind);
  code=code.replaceAll('/'+path,'data:application/json;base64,'+Buffer.from(read(path)).toString('base64'));
}
page=page.replace(js,()=>'<script type="module">'+code.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace(css,()=>'<style>'+read(style[1])+'</style>');
assert(!page.includes('"/assets/'),'Unexpected external build asset');
writeFileSync('dist/GOST-Schematic.html',page);
