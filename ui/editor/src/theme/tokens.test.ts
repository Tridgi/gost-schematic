import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { visualTokens } from './tokens.ts';
const contrast=(a:string,b:string)=>{
  const l=(hex:string)=>{const rgb=hex.slice(1).match(/../g)!.map(x=>parseInt(x,16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];};
  const [x,y]=[l(a),l(b)].sort((a,b)=>b-a);return (x+0.05)/(y+0.05);
};
test('text, muted text and focus have sufficient contrast in every palette',()=>{
  for(const [name,p] of Object.entries(visualTokens)){
    for(const surface of [p.root,p.surface,p.pane]){
      assert.ok(contrast(p.ink,surface)>=4.5,name+' text');
      assert.ok(contrast(p.muted,surface)>=4.5,name+' muted text');
      assert.ok(contrast(p.focus,surface)>=3,name+' focus');
    }
    assert.ok(contrast(p.accent,p.root)>=4.5,name+' accent');
    assert.deepEqual(Object.keys(p),Object.keys(visualTokens.dark));
  }
});
