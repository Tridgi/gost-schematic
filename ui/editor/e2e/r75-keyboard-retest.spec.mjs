import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

test('Cyrillic physical Ctrl+A/D/Z/Y/S/Shift+S from the editor preserve document history',async({page})=>{
  await page.goto('/');
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  await expect(canvas).toBeVisible();
  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-project').click();
  const paper=await page.getByTestId('gscad-paper-outline').boundingBox();
  for(const x of [.3,.64]){
    await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
    await page.mouse.click(paper.x+paper.width*x,paper.y+paper.height*.5);
  }
  await expect(canvas).toBeFocused();
  const press=(key,code,shiftKey=false)=>canvas.dispatchEvent('keydown',{key,code,shiftKey,ctrlKey:true,bubbles:true,cancelable:true});
  const save=async(shiftKey)=>{
    const event=page.waitForEvent('download');
    await press(shiftKey?'Ы':'ы','KeyS',shiftKey);
    return JSON.parse(readFileSync(await (await event).path(),'utf8')).project;
  };
  const initial=await save(false);
  await press('ф','KeyA');
  await expect(page.getByTestId('group-selection-summary')).toContainText('2');
  await press('в','KeyD');
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(4);
  const duplicated=await save(true);
  expect(new Set(duplicated.components.map(x=>x.id)).size).toBe(4);
  expect(duplicated.nets).toEqual(initial.nets);
  await press('я','KeyZ');
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(2);
  expect(await save(false)).toEqual(initial);
  await press('н','KeyY');
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(4);
  expect(await save(false)).toEqual(duplicated);
});
