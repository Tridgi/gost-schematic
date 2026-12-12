import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const dialog=page=>page.getByRole('dialog',{name:'Перечень элементов'});
async function openList(page){
  await page.getByRole('button',{name:'Перечень',exact:true}).click();
  const panel=dialog(page);
  await expect(panel).toBeVisible();
  return panel;
}
async function place(page,x,ref){
  await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
  const bounds=await page.getByTestId('gscad-signed-svg-canvas').boundingBox();
  await page.mouse.click(bounds.x+bounds.width*x,bounds.y+bounds.height/2);
  await expect(page.getByTestId('symbol-'+ref)).toBeVisible();
}
async function download(page,panel){
  const download=page.waitForEvent('download');
  await panel.getByRole('button',{name:/Скачать.*CSV/}).click();
  const file=await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const bytes=readFileSync(await file.path());
  expect(bytes.subarray(0,3).toString('hex')).toBe('efbbbf');
  return bytes.subarray(3).toString('utf8').trimEnd().split('\r\n');
}

test('blank parts list contains no unused library items and closes with Escape',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
  const panel=await openList(page);
  await expect(panel.getByText('DRAFT',{exact:true})).toBeVisible();
  await expect(panel.getByText(/Добавьте элементы на схему/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Скачать CSV'})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('project-toolbar')).not.toContainText('Не сохранено');
});

test('group by type and nominal across sheets, filter, export and navigate',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
  await place(page,.3,'R1');
  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-sheet').click();
  await page.getByRole('tab',{name:'Лист 2',exact:true}).click();
  await place(page,.4,'R2');
  await place(page,.7,'R3');
  const field=page.getByTestId('inspector-nominal');
  await field.fill('=SUM(1;2)&"А"');
  await field.press('Enter');
  const panel=await openList(page);
  const rows=panel.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('R1');
  await expect(rows.first()).toContainText('R2');
  await expect(rows.first().getByRole('cell',{name:'2',exact:true})).toBeVisible();
  const lines=await download(page,panel);
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain('"R1, R2";"Постоянный резистор";"1к";"2";');
  expect(lines[2]).toContain(`;"'=SUM(1;2)&""А""";`);
  expect(lines[2]).toContain('"DRAFT"');
  await panel.getByRole('combobox',{name:'Лист'}).selectOption({label:'Лист 2'});
  await expect(panel.getByRole('button',{name:'R1',exact:true})).toHaveCount(0);
  const search=panel.getByRole('searchbox');
  await search.fill('РЕЗИСТОР 1к');
  await expect(rows).toHaveCount(1);
  const filtered=await download(page,panel);
  expect(filtered).toHaveLength(2);
  expect(filtered[1]).toContain('"R2";"Постоянный резистор";"1к";"1";"Лист 2"');
  await search.fill('R1');
  await expect(panel.getByText(/Совпадений нет/)).toBeVisible();
  await panel.getByRole('button',{name:'Сбросить'}).click();
  await panel.getByRole('button',{name:'R1',exact:true}).click();
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('symbol-R1')).toBeVisible();
  await expect(page.getByLabel('Позиционное обозначение')).toHaveValue('R1');
});
