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
});
