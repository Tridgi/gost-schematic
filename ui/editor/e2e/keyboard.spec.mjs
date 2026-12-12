import {test,expect} from '@playwright/test';

// Playwright's keyboard sends US layout key values. Dispatch the corresponding
// browser events explicitly to exercise key, code and cancellation together.
async function key(target,key,code,ctrlKey=false){
  return target.evaluate((node,init)=>node.dispatchEvent(new KeyboardEvent('keydown',{
    ...init,bubbles:true,cancelable:true
  })),{key,code,ctrlKey});
}

test('Russian shortcuts respect the focused field and command dialog',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-demo').click();
  const select=page.getByTestId('tool-select');
  const wire=page.getByTestId('tool-wire');
  await select.focus();
  expect(await key(select,'ц','KeyW')).toBe(false);
  await expect(wire).toHaveAttribute('aria-pressed','true');

  const search=page.getByTestId('catalog-search');
  await search.fill('номинал');
  expect(await key(search,'м','KeyV')).toBe(true);
  expect(await key(search,'я','KeyZ',true)).toBe(true);
  expect(await key(search,'ы','KeyS',true)).toBe(false);
  await expect(search).toHaveValue('номинал');
  await expect(wire).toHaveAttribute('aria-pressed','true');

  expect(await key(search,'л','KeyK',true)).toBe(false);
  const dialog=page.getByRole('dialog',{name:'Команды'});
  await expect(dialog).toBeVisible();
  expect(await key(dialog,'м','KeyV')).toBe(true);
  await expect(wire).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await wire.focus();
  await page.keyboard.press('v');
  await expect(select).toHaveAttribute('aria-pressed','true');
});

test('command search shows empty state, clears and executes one match by Enter',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
  await page.keyboard.press('Control+k');
  const search=page.getByLabel('Поиск команды');
  await expect(search).toBeFocused();
  await search.fill('неизвестная');
  await expect(page.getByText('Команда не найдена')).toBeVisible();
  await search.press('Escape');
  await expect(search).toBeHidden();
  await page.keyboard.press('Control+k');
  await expect(search).toHaveValue('');
  await search.fill('настрой');
  await search.press('Enter');
  await expect(page.getByRole('dialog',{name:'Настройки интерфейса'})).toBeVisible();
});
