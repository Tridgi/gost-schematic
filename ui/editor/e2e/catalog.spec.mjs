import {test,expect} from '@playwright/test';

for(const width of [768,900]){
  test('catalog and inspector share the narrow workspace at '+width,async({page})=>{
    await page.setViewportSize({width,height:600});
    await page.goto('/');
    await page.getByTestId('start-new').click();
    const header=page.getByTestId('project-toolbar');
    const catalog=header.getByRole('button',{name:'Показать библиотеку УГО'});
    const inspector=header.getByRole('button',{name:'Показать инспектор'});
    await expect(catalog).toHaveAttribute('aria-expanded','false');
    await expect(inspector).toHaveAttribute('aria-expanded','false');
    await expect(header.getByRole('button',{name:'Экспорт'})).toBeInViewport({ratio:1});
    for(const button of await header.getByRole('button').all()){
      await expect(button).toBeInViewport({ratio:1});
    }

    await inspector.click();
    await expect(inspector).toHaveAttribute('aria-expanded','true');
    await catalog.click();
    await expect(inspector).toHaveAttribute('aria-expanded','false');
    await expect(catalog).toHaveAttribute('aria-expanded','true');

    const search=page.getByTestId('catalog-search');
    const resistor=page.getByTestId('catalog-item-symbol/resistor.fixed');
    const capacitor=page.getByTestId('catalog-item-symbol/capacitor.fixed');
    await expect(resistor).toBeInViewport({ratio:1});
    await expect(capacitor).toBeInViewport({ratio:1});
    const results=page.getByTestId('catalog-results');
    expect(await results.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    await search.fill('  РЕЗИСТОР  ');
    await expect(resistor).toContainText('Постоянный резистор');
    await expect(capacitor).toHaveCount(0);
    await search.fill('емкости');
    await expect(capacitor).toBeVisible();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await search.fill('нет такого элемента');
    await expect(page.getByText('Совпадений нет',{exact:false})).toBeVisible();
    await page.getByRole('button',{name:'Очистить поиск'}).click();
    await expect(search).toBeFocused();
    await search.fill('symbol/resistor.fixed');
    await expect(capacitor).toHaveCount(0);
    await resistor.click();
    await expect(catalog).toHaveAttribute('aria-expanded','false');
    await expect(catalog).toBeFocused();
    await expect(search).not.toBeInViewport();
    await catalog.click();
    await page.getByRole('button',{name:'Повторить выбор — Постоянный резистор'}).click();
    await expect(catalog).toHaveAttribute('aria-expanded','false');
  });
}

test('TL494 demo explains how to unlock placement',async({page})=>{
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/');
  await page.getByTestId('start-demo').click();
  await expect(page.getByText('В примере нельзя добавлять элементы.',{exact:false})).toBeVisible();
  await page.getByTestId('catalog-search').fill('шоттки');
  const diode=page.getByTestId('catalog-item-symbol/diode.schottky');
  await expect(diode).toContainText('Диод Шоттки');
  await expect(diode).toBeDisabled();
  await page.getByTestId('catalog-info-symbol/diode.schottky').click();
  const dialog=page.getByRole('dialog',{name:'Диод Шоттки'});
  await expect(dialog).toContainText('symbol/diode.schottky');
  await expect(dialog.getByRole('button',{name:'Выбрать для размещения'})).toHaveCount(0);
});

test('group, pin count, alias and source identify the right symbol in the full library',async({page})=>{
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/');
  await page.getByTestId('start-new').click();
  const results=page.getByTestId('catalog-results');
  const all=results.locator('[data-testid^="catalog-item-"]');
  await expect.poll(()=>all.count()).toBeGreaterThanOrEqual(100);
  const total=await all.count();
  const group=page.getByRole('combobox',{name:'Группа УГО'});
  const pins=page.getByRole('combobox',{name:'Число выводов'});
  const search=page.getByTestId('catalog-search');
  await group.selectOption({label:'Диоды'});
  await expect(page.getByTestId('catalog-item-symbol/resistor.fixed')).toHaveCount(0);
  await pins.selectOption('3');
  await expect(page.getByTestId('catalog-item-symbol/diode.zener')).toHaveCount(0);
  await pins.selectOption('2');
  await search.fill('Зенера');
  await expect(all).toHaveCount(1);
  await expect(all).toContainText('Стабилитрон');
  await page.getByTestId('catalog-info-symbol/diode.zener').click();
  const dialog=page.getByRole('dialog',{name:'Стабилитрон'});
  await expect(dialog).toContainText('symbol/diode.zener');
  await expect(dialog.getByTestId('catalog-sources')).toContainText('ГОСТ 2.730-73');
  await expect(dialog.getByText('2',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Выбрать для размещения'}).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button',{name:'Сбросить фильтры'}).click();
  await expect(all).toHaveCount(total);
  await expect(search).toHaveValue('');
  await expect(group).toHaveValue('');
  await expect(pins).toHaveValue('');
  await search.fill('symbol/resistor.fixed');
  await expect(page.getByRole('button',{name:'Повторить выбор — Стабилитрон'})).toBeVisible();
});
