import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

test('first launch, keyboard access, placement, save and reopen from home',async({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:/Редактор/})).toBeVisible();
  await expect(page.getByTestId('gscad-signed-svg-canvas')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('start-new')).toBeFocused();
  await page.keyboard.press('Enter');
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(0);
  const resistor=page.getByTestId('catalog-item-symbol/resistor.fixed');
  await resistor.click();
  await expect(page.getByText(/Укажите место/)).toBeVisible();
  await page.keyboard.press('Escape');
  await canvas.click();
  await expect(page.getByTestId('symbol-R1')).toHaveCount(0);
  await resistor.click();
  await canvas.click();
  await expect(page.getByTestId('symbol-R1')).toBeVisible();
  await page.getByLabel('Номинал',{exact:true}).fill('10 кОм');
  await page.getByLabel('Номинал',{exact:true}).press('Enter');
  const download=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const buffer=readFileSync(await (await download).path());
  await page.reload();
  const picker=page.waitForEvent('filechooser');
  await page.getByTestId('start-open').click();
  await (await picker).setFiles({name:'Схема.gscad.json',mimeType:'application/json',buffer});
  await expect(page.getByTestId('symbol-R1')).toBeVisible();
  await expect(page.getByTestId('inspector-nominal')).toHaveValue('10 кОм');
});

test('bad files and a missing demo do not block creating a project',async({page})=>{
  await page.route('**/fixtures/**',route=>route.abort());
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('пример');
  await page.getByTestId('project-file-input').setInputFiles({
    name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')
  });
  await expect(page.getByRole('alert')).toContainText('Не удалось открыть');
  await page.getByTestId('start-new').click();
  await expect(page.getByTestId('gscad-signed-svg-canvas')).toBeVisible();
});

test('import from an agent keeps unsaved changes and validates before opening',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
  const download=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const json=readFileSync(await (await download).path(),'utf8');
  await page.reload();
  await page.getByRole('button',{name:/Работа с агентом/}).click();
  const input=page.getByLabel('JSON проекта');
  await input.fill('{"format":1,"format":2}');
  const apply=page.getByRole('button',{name:'Загрузить схему'});
  await apply.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue('{"format":1,"format":2}');
  await input.fill(json);
  await apply.click();
  await expect(page.getByTestId('project-toolbar')).toContainText('Не сохранено');
  await expect(page.getByTestId('gscad-signed-svg-canvas')).toBeVisible();
});

test('real MCP project opens and retains its connections when saved',async({page})=>{
  test.skip(!process.env.MCP_SAMPLE,'Run with MCP_SAMPLE pointing to agent/demo.mjs output');
  const json=readFileSync(process.env.MCP_SAMPLE,'utf8');
  await page.goto('/');
  await page.getByRole('button',{name:/Работа с агентом/}).click();
  await page.getByLabel('JSON проекта').fill(json);
  await page.getByRole('button',{name:'Загрузить схему'}).click();
  for(const name of ['R1','C1'])await expect(page.getByTestId('symbol-'+name)).toBeVisible();
  await expect(page.locator('[data-net-id]')).toHaveCount(1);
  const download=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const saved=JSON.parse(readFileSync(await (await download).path(),'utf8'));
  const original=JSON.parse(json).project;
  expect(saved.project.nets).toEqual(original.nets);
  expect(saved.project.sheets[0].wires).toEqual(original.sheets[0].wires);
});
