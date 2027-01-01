import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('118 basic UGO and 112 separately selectable profiles; starter uses the new LED', async ({page})=>{
  await page.goto('/');
  const paper=page.getByTestId('gscad-paper-outline');
  await expect(paper).toBeVisible();
  await expect(page.getByText('Библиотека УГО · 119',{exact:true})).toBeVisible();
  // One project-local GB1 exists on this sheet; it is not part of the 118 installed UGO.
  const led=page.getByTestId('symbol-VD1');
  await expect(led).toBeVisible();
  const firstSave=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const demo=JSON.parse(readFileSync(await (await firstSave).path(),'utf8'));
  const glyph=demo.project.symbol_definitions.find(s=>s.id==='symbol/diode.led');
  expect(glyph.revision).toBe(3);
  expect(glyph.graphics).toContainEqual({kind:'line',points_um:[[-2500,0],[2500,0]],stroke_um:300});
  expect(demo.project.nets).toHaveLength(3);

  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-project').click();
  await expect(page.getByText('Библиотека УГО · 118',{exact:true})).toBeVisible();
  const config=page.getByTestId('transistor-configure');
  await expect(config).toContainText('112');
  await config.click();
  const families=page.getByLabel('Семейство транзистора');
  const variants=page.getByLabel('Конфигурация транзистора');
  const names=await families.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value));
  let count=0;
  for(const name of names){
    await families.selectOption(name);
    count+=await variants.locator('option').count();
  }
  expect(count).toBe(112);
  await families.selectOption('igbt_n');
  await page.getByTestId('transistor-place').click();
  await expect(page.getByRole('dialog',{name:'Настройка транзистора'})).toBeHidden();
  const b=await paper.boundingBox();
  await page.mouse.move(b.x+b.width*.45,b.y+b.height*.48);
  await expect(page.getByTestId('gscad-placement-preview')).toBeVisible();
  await page.mouse.click(b.x+b.width*.45,b.y+b.height*.48);
  await expect(page.getByTestId('symbol-VT1')).toBeVisible();

  await page.getByTestId('catalog-search').fill('реактор токоограничивающий');
  await page.getByTestId('catalog-item-symbol/reactor.current_limiting').click();
  await page.mouse.click(b.x+b.width*.7,b.y+b.height*.48);
  await expect(page.locator('[data-ugo-curve="arc270"]')).toBeVisible();
  const event=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const saved=await (await event).path();
  const doc=JSON.parse(readFileSync(saved,'utf8'));
  expect(doc.project.symbol_definitions).toHaveLength(119); // 118 installed + only the one used profile
  expect(doc.project.symbol_definitions.find(s=>s.part_id.startsWith('transistor.igbt_n.layout_')).catalog_source.symbol_sha256)
    .toMatch(/^[a-f0-9]{64}$/);
  await page.getByTestId('project-file-input').setInputFiles(saved);
  await expect(page.getByTestId('symbol-VT1')).toBeVisible();
});
