import {test, expect} from '@playwright/test';

test('terminal palettes persist from the start screen to the editor without changing printed SVG', async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Переключить тему'}).click();
  const root=page.locator('html');
  for(const palette of ['graphite','green','amber','violet']){
    await page.getByTestId('theme-'+palette).click();
    await expect(root).toHaveAttribute('data-palette',palette);
    await expect(page.getByTestId('theme-'+palette)).toHaveAttribute('aria-pressed','true');
  }
  await page.reload();
  await expect(root).toHaveAttribute('data-palette','violet');
  await page.getByTestId('start-new').click();
  await expect(root).toHaveAttribute('data-palette','violet');
  async function svg(){
    await page.getByRole('button',{name:'Экспорт',exact:true}).click();
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:'Экспортировать'}).click();
    const chunks=[];
    for await(const chunk of await (await download).createReadStream())chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  }
  const first=await svg();
  await page.getByRole('button',{name:'Настройки',exact:true}).click();
  await page.getByTestId('theme-green').click();
  await page.keyboard.press('Escape');
  expect(await svg()).toBe(first);
});
