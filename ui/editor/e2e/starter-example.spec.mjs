import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const wires = page => page.locator('.electric-wires > g[data-net-id]');
const menu = page => page.getByRole('button',{name:'Файл',exact:true}).click();
const assertDemo = async page => {
  await expect(page.getByTestId('gscad-signed-svg-canvas')).toBeVisible();
  await expect(page.getByTestId('gscad-paper-label')).toContainText('A4');
  for(const name of ['GB1','R1','VD1']) await expect(page.getByTestId('symbol-'+name)).toBeVisible();
  await expect(page.getByTestId('symbol-DA1')).toHaveCount(0);
  await expect(wires(page)).toHaveCount(3);
  await expect(page.getByTestId('project-toolbar')).not.toContainText('Не сохранено');
};

test('startup LED is wired and editable; New and Open example keep separate documents', async ({page})=>{
  await page.goto('/');
  await assertDemo(page);
  const event=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const file=await (await event).path();
  const demo=JSON.parse(readFileSync(file,'utf8'));
  expect(demo.project.nets.map(n=>[n.name,n.route_status,n.members.length]))
    .toEqual([['+5 В','verified',2],['R1 → VD1','verified',2],['0 В','verified',2]]);
  expect(demo.project.components.find(c=>c.refdes==='R1').value).toBe('330 Ом');
  expect(demo.project.sheets[0].wires.flatMap(w=>[w.vertices[0],w.vertices.at(-1)])
    .every(v=>v.anchor.kind==='pin')).toBe(true);
  await menu(page);await page.getByTestId('new-project').click();
  await expect(page.getByTestId('gscad-paper-label')).toContainText('A3');
  await expect(page.locator('[data-testid^="symbol-"]')).toHaveCount(0);
  await expect(wires(page)).toHaveCount(0);

  await page.getByTestId('project-file-input').setInputFiles(file);
  await assertDemo(page);
  const resistorId=await page.getByTestId('symbol-R1').getAttribute('data-component-id');
  await page.getByRole('button',{name:'Показать сетку'}).click();
  await expect(page.getByTestId('project-toolbar')).toContainText('Не сохранено');
  page.once('dialog',dialog=>dialog.dismiss());
  await menu(page);await page.getByTestId('open-starter-example').click();
  await expect(page.getByTestId('symbol-R1')).toHaveAttribute('data-component-id',resistorId);
  await expect(page.getByTestId('project-toolbar')).toContainText('Не сохранено');
  page.once('dialog',dialog=>dialog.accept());
  await menu(page);await page.getByTestId('open-starter-example').click();
  await assertDemo(page);
  await expect(page.getByTestId('symbol-R1')).not.toHaveAttribute('data-component-id',resistorId);
});

test('startup example exports real SVG and PNG300', async ({page})=>{
  await page.goto('/');
  await assertDemo(page);
  const openExport=()=>page.getByRole('button',{name:'Экспорт',exact:true}).click();
  await openExport();
  const svgEvent=page.waitForEvent('download');
  await page.getByRole('button',{name:'Экспортировать'}).click();
  const svg=readFileSync(await (await svgEvent).path(),'utf8');
  expect(svg).toContain('width="297mm"');
  expect(svg).toContain('330 Ом');
  expect(svg).toContain('data-layer="wires"');
  await openExport();
  await page.getByText('PNG 300 DPI',{exact:true}).click();
  const pngEvent=page.waitForEvent('download');
  await page.getByRole('button',{name:'Экспортировать'}).click();
  const png=readFileSync(await (await pngEvent).path());
  expect(png.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(Math.round(297/25.4*300));
  expect(png.readUInt32BE(20)).toBe(Math.round(210/25.4*300));
  const phys=png.indexOf('pHYs');
  expect(phys).toBeGreaterThan(0);
  expect(png.readUInt32BE(phys+4)).toBe(11811);
  expect(png.readUInt32BE(phys+8)).toBe(11811);
});
