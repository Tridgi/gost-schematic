import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

test('R75 real Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z undo a mouse-drawn T branch and restore exact project snapshots',async({page})=>{
  await page.goto('/?fixture=tl494');await page.getByRole('button',{name:'Файл',exact:true}).click();await page.getByTestId('new-project').click();
  const canvas=page.getByTestId('gscad-signed-svg-canvas');await expect(canvas).toHaveAttribute('data-camera-ready','true');
  const paper=await page.getByTestId('gscad-paper-outline').boundingBox();
  for(const [x,y] of [[.23,.3],[.75,.3],[.5,.7]]){
    await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
    await page.mouse.click(paper.x+paper.width*x,paper.y+paper.height*y);
  }
  const saved=async()=>{const d=page.waitForEvent('download');await page.getByTestId('save-project').click();return JSON.parse(readFileSync(await (await d).path(),'utf8'));};
  const doc=await saved(),[a,b,c]=doc.project.components;
  await page.getByTestId('tool-wire').click();
  await page.getByTestId('signed-pin-'+a.id+'-2').click();await page.getByTestId('signed-pin-'+b.id+'-1').click();
  await page.getByTestId('tool-select').click();
  const before=await saved(),w=before.project.sheets[0].wires[0];
  const mid=await page.locator('[data-segment-id="'+w.segments[0].id+'"]').evaluate(el=>{
    const pt=el.ownerSVGElement.createSVGPoint();pt.x=(Number(el.getAttribute('x1'))+Number(el.getAttribute('x2')))/2;pt.y=(Number(el.getAttribute('y1'))+Number(el.getAttribute('y2')))/2;
    const p=pt.matrixTransform(el.getScreenCTM());return {x:p.x,y:p.y};
  });
  await page.getByTestId('tool-wire').click();await page.getByTestId('signed-pin-'+c.id+'-1').click();
  await page.mouse.move(mid.x,mid.y);await expect(page.getByTestId('wire-tap-preview')).toBeVisible();await page.mouse.click(mid.x,mid.y);
  await expect(page.locator('[data-junction-id]')).toHaveCount(1);await expect(page.locator('.electric-wires > g')).toHaveCount(3);
  await page.getByTestId('tool-select').click();
  const after=await saved();expect(after.project.nets).toHaveLength(1);expect(after.project.nets[0].members).toHaveLength(3);
  expect(after.project.sheets[0].junctions).toHaveLength(1);expect(after.project).not.toEqual(before.project);
  await page.getByTestId('tool-select').click();await expect(canvas).toBeFocused();
  await page.getByRole('button',{name:/ERC\/DRC/}).click();await expect(page.getByTestId('diagnostics-panel')).toBeVisible();
  const last=page.getByTestId('diagnostic-last-operation');
  const junction=page.locator('[data-junction-id]'),wireGroups=page.locator('.electric-wires > g');
  await page.keyboard.press('Control+z');
  await expect(junction).toHaveCount(0);await expect(wireGroups).toHaveCount(1);
  await expect(last).toContainText('Undo: восстановлена целостная модель проекта.');
  expect((await saved()).project).toEqual(before.project);
  await page.keyboard.press('Control+y');
  await expect(junction).toHaveCount(1);await expect(wireGroups).toHaveCount(3);
  await expect(last).toContainText('Redo: восстановлена целостная модель проекта.');
  expect((await saved()).project).toEqual(after.project);
  await canvas.focus();await expect(canvas).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(junction).toHaveCount(0);await expect(wireGroups).toHaveCount(1);expect((await saved()).project).toEqual(before.project);
  await page.keyboard.press('Control+Shift+Z');
  await expect(junction).toHaveCount(1);await expect(wireGroups).toHaveCount(3);expect((await saved()).project).toEqual(after.project);
  await page.keyboard.press('Control+z');expect((await saved()).project).toEqual(before.project);
  await page.keyboard.press('Control+z');
  await expect(wireGroups).toHaveCount(0);expect((await saved()).project).toEqual(doc.project);
  await page.keyboard.press('Control+y');expect((await saved()).project).toEqual(before.project);
  await page.keyboard.press('Control+Shift+Z');expect((await saved()).project).toEqual(after.project);
});

test('R75 second simplify-routes is an exact no-op and real Ctrl+Z/Ctrl+Y restore exact snapshots',async({page})=>{
  await page.goto('/?fixture=tl494');
  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-project').click();
  const paper=await page.getByTestId('gscad-paper-outline').boundingBox();
  for(const [x,y] of [[.25,.35],[.7,.55]]){
    await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
    await page.mouse.click(paper.x+paper.width*x,paper.y+paper.height*y);
  }
  const saved=async()=>{
    const d=page.waitForEvent('download');await page.getByTestId('save-project').click();
    return JSON.parse(readFileSync(await (await d).path(),'utf8'));
  };
  const placed=await saved(),[a,b]=placed.project.components;
  await page.getByTestId('tool-wire').click();
  await page.getByTestId('signed-pin-'+a.id+'-2').click();await page.getByTestId('signed-pin-'+b.id+'-1').click();
  await page.getByTestId('tool-select').click();
  const stairs=await saved(),w=stairs.project.sheets[0].wires[0],start=w.vertices[0],end=w.vertices.at(-1);
  const [x0,y0]=start.at_um,[x1,y1]=end.at_um;
  const xa=Math.round(x0+(x1-x0)*.25),xb=Math.round(x0+(x1-x0)*.5),xc=Math.round(x0+(x1-x0)*.75);
  const ya=Math.round(y0+(y1-y0)/3),yb=Math.round(y0+2*(y1-y0)/3);
  const bends=[[xa,y0],[xa,ya],[xb,ya],[xb,yb],[xc,yb],[xc,y1]];
  w.vertices=[start,...bends.map((at_um,i)=>({id:'stairs-v'+i,at_um,anchor:{kind:'bend'}})),end];
  w.segments=w.vertices.slice(1).map((v,i)=>({id:'stairs-s'+i,from_vertex_id:w.vertices[i].id,to_vertex_id:v.id}));
  await page.getByTestId('project-file-input').setInputFiles({name:'stairs.gscad',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(stairs))});
  const segs=page.locator('[data-wire-id="'+w.id+'"] [data-segment-id]');
  await expect(segs).toHaveCount(7);
  const uploaded=await saved();expect(uploaded.project).toEqual(stairs.project);
  const simplify=async()=>{
    page.once('dialog',d=>d.accept());
    await page.getByRole('button',{name:'Правка',exact:true}).click();
    await page.getByTestId('simplify-routes').click();
  };
  await simplify();
  await expect(segs).toHaveCount(3);
  const optimized=await saved();
  expect(optimized.project).not.toEqual(uploaded.project);
  expect(optimized.project.sheets[0].instances).toEqual(stairs.project.sheets[0].instances);
  expect(optimized.project.nets.map(n=>[n.id,n.members])).toEqual(stairs.project.nets.map(n=>[n.id,n.members]));
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  await page.getByTestId('tool-select').click();await expect(canvas).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(segs).toHaveCount(7);expect((await saved()).project).toEqual(uploaded.project);
  await page.keyboard.press('Control+y');
  await expect(segs).toHaveCount(3);expect((await saved()).project).toEqual(optimized.project);
  await simplify();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(segs).toHaveCount(3);
  await page.getByRole('button',{name:/ERC\/DRC/}).click();
  await expect(page.getByTestId('diagnostic-last-operation')).toContainText('Без изменений: безопасного улучшения не найдено.');
  expect((await saved()).project).toEqual(optimized.project);
  await canvas.focus();await expect(canvas).toBeFocused();
  await page.keyboard.press('Control+Shift+Z');
  await expect(segs).toHaveCount(3);expect((await saved()).project).toEqual(optimized.project);
  await page.keyboard.press('Control+z');
  await expect(segs).toHaveCount(7);expect((await saved()).project).toEqual(uploaded.project);
  await page.keyboard.press('Control+Shift+Z');
  await expect(segs).toHaveCount(3);expect((await saved()).project).toEqual(optimized.project);
});

test('R75 physical Ctrl+Z/Ctrl+Y while an inspector field is focused never undo the schematic',async({page})=>{
  await page.goto('/?fixture=tl494');
  await page.getByRole('button',{name:'Файл',exact:true}).click();await page.getByTestId('new-project').click();
  const saved=async()=>{const d=page.waitForEvent('download');await page.getByTestId('save-project').click();return JSON.parse(readFileSync(await (await d).path(),'utf8'));};
  const doc=await saved();
  const paper=await page.getByTestId('gscad-paper-outline').boundingBox();
  await page.getByTestId('catalog-item-symbol/resistor.fixed').click();await page.mouse.click(paper.x+paper.width*.4,paper.y+paper.height*.45);
  await expect(page.getByTestId('symbol-R1')).toBeVisible();
  const before=await saved();expect(before.project.components).toHaveLength(1);
  const nominal=page.getByTestId('inspector-nominal');await nominal.click();await expect(nominal).toBeFocused();
  const draft=await nominal.inputValue();
  await nominal.pressSequentially('X');
  await page.keyboard.press('Control+z');await page.keyboard.press('Control+y');
  await expect(page.getByTestId('symbol-R1')).toBeVisible();
  await nominal.press('Escape');await expect(nominal).toHaveValue(draft);
  expect(await nominal.evaluate(el=>el===document.activeElement)).toBe(true);
  expect((await saved()).project).toEqual(before.project);
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  await canvas.focus();await expect(canvas).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(0);expect((await saved()).project).toEqual(doc.project);
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('symbol-R1')).toBeVisible();expect((await saved()).project).toEqual(before.project);
});
