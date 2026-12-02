import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { visualTokens } from './tokens.ts';
const contrast=(a:string,b:string)=>{
  const l=(hex:string)=>{const rgb=hex.slice(1).match(/../g)!.map(x=>parseInt(x,16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];};
  const [x,y]=[l(a),l(b)].sort((a,b)=>b-a);return (x+0.05)/(y+0.05);
};
test('normal + muted foreground pair AA in both themes',()=>{
  for(const p of Object.values(visualTokens)){assert.ok(contrast(p.ink,p.pane)>=4.5);assert.ok(contrast(p.muted,p.pane)>=4.5);}
});
test('symmetric semantic keys in both themes',()=>assert.deepEqual(Object.keys(visualTokens.dark),Object.keys(visualTokens.light)));

test('Industrial Ambient CSS and TypeScript tokens stay in sync', () => {
  const css = readFileSync(new URL('./design-tokens.css', import.meta.url), 'utf8');
  for (const [scheme, palette] of Object.entries(visualTokens)) {
    const block = css.split(`[data-mantine-color-scheme='${scheme}'] {`)[1]?.split('}')[0];
    assert.ok(block, `missing ${scheme} CSS palette`);
    for (const [key, color] of Object.entries(palette)) {
      const cssKey = key === 'selection' ? 'selected' : key.replace(/[A-Z]/g, c => '-'+c.toLowerCase());
      assert.equal(block.match(new RegExp(`--gscad-${cssKey}:\\s*(#[0-9a-f]{6});`))?.[1], color,
        `${scheme} ${key}`);
    }
  }
});

test('Ambient text and focus have contrast on actual UI surfaces', () => {
  for (const [scheme, p] of Object.entries(visualTokens)) {
    for (const bg of [p.root,p.surface,p.pane,p.raised,p.selection]) {
      for (const fg of [p.ink,p.muted,p.accent,p.warn,p.error]) {
        assert.ok(contrast(fg,bg)>=4.5, `${scheme}: text ${fg} on ${bg}`);
      }
      assert.ok(contrast(p.focus,bg)>=3, `${scheme}: focus on ${bg}`);
    }
    assert.ok(contrast(p.controlBorder,p.surface)>=3, `${scheme}: control border`);
    for (const bg of [p.action,p.actionHover]) {
      assert.ok(contrast(p.actionInk,bg)>=4.5, `${scheme}: filled action text`);
    }
  }
});
