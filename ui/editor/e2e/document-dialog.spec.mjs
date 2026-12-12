import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
async function openRibbonCommand(page,tab,command){
  await button(page,tab).click();
  await button(page,command).click();
}
async function newText(page){
  await openRibbonCommand(page,'Главная','Текст T');
  const paper=page.getByTestId('gscad-paper-outline');
  await expect(paper).toBeVisible();
  const box=await paper.boundingBox();
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  return page.getByRole('dialog',{name:'Новая надпись'});
}
async function save(page){
  const download=page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  return JSON.parse(readFileSync(await (await download).path(),'utf8')).project;
}
test.beforeEach(async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
});

test('rename project and active sheet, reject blank and duplicate names',async({page})=>{
  await openRibbonCommand(page,'Разметка','Названия');
  const dialog=page.getByRole('dialog',{name:'Названия проекта и листа'});
  const title=dialog.getByLabel('Название проекта',{exact:true});
  const sheetName=dialog.getByLabel('Название листа',{exact:true});
  await title.fill('Питание 24 В');
  await sheetName.fill('   ');
  await button(dialog,'Сохранить').click();
  await expect(dialog.getByRole('alert')).toContainText('Введите названия');
  await sheetName.fill('Входной фильтр');
  await sheetName.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('project-toolbar')).toContainText('Питание 24 В');
  const {title:name,sheets}=await save(page);
  expect(name).toBe('Питание 24 В');
  expect(sheets[0].name).toBe('Входной фильтр');
  expect(sheets[0].title_block.title).toBe('Входной фильтр');
  await openRibbonCommand(page,'Вставка','Новый лист');
  await page.getByRole('tab',{name:'Лист 2',exact:true}).click();
  await openRibbonCommand(page,'Разметка','Названия');
  await sheetName.fill('Входной фильтр');
  await button(dialog,'Сохранить').click();
  await expect(dialog.getByRole('alert')).toContainText('Лист с таким названием уже есть');
  await expect(sheetName).toHaveValue('Входной фильтр');
  await button(dialog,'Отмена').click();
  expect((await save(page)).sheets.map(s=>s.name)).toEqual(['Входной фильтр','Лист 2']);
});

test('millimetre text positions, editing and confirmed deletion preserve electrical data',async({page})=>{
  const adding=await newText(page);
  const text=adding.getByLabel('Текст надписи',{exact:true});
  await expect(text).toBeFocused();
  await text.fill('Выход 5 В');
  await adding.getByLabel('X, мм',{exact:true}).fill('120,1250');
  await adding.getByLabel('Y, мм',{exact:true}).fill('85.75');
  await adding.getByLabel('Высота букв, мм',{exact:true}).selectOption({label:'5'});
  await button(adding,'Добавить').click();
  await expect(adding.getByRole('alert')).toContainText('трёх знаков');
  await adding.getByLabel('X, мм',{exact:true}).fill('120,125');
  await button(adding,'Добавить').click();
  const ink=page.locator('.cad-sheet-texts text');
  await expect(ink).toHaveText('Выход 5 В');
  const {sheets}=await save(page);
  const original=sheets[0].texts[0];
  expect(original).toMatchObject({text:'Выход 5 В',height_um:5000,at_um:[120125,85750]});

  await openRibbonCommand(page,'Вставка','Все надписи');
  const editing=page.getByRole('dialog',{name:'Надписи на листе'});
  await expect(editing.getByLabel('X, мм',{exact:true})).toHaveValue('120,125');
  await editing.getByLabel('Текст надписи',{exact:true}).fill('Выход 12 В');
  await button(editing,'Сохранить').click();
  await expect(ink).toHaveText('Выход 12 В');
  expect((await save(page)).sheets[0].texts).toEqual([{...original,text:'Выход 12 В'}]);

  await openRibbonCommand(page,'Вставка','Все надписи');
  await button(editing,'Удалить').click();
  await button(editing,'Оставить').click();
  await expect(ink).toHaveText('Выход 12 В');
  await button(editing,'Удалить').click();
  await button(editing,'Подтвердить удаление').click();
  await expect(ink).toHaveCount(0);
  const result=await save(page);
  expect(result.sheets[0].texts).toHaveLength(0);
  expect(result.nets).toHaveLength(0);
  expect(result.components).toHaveLength(0);
  expect(result.sheets[0].wires).toHaveLength(0);
  await openRibbonCommand(page,'Вставка','Все надписи');
  await expect(editing).toContainText('пока нет надписей');
});
