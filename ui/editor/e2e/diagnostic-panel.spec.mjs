import {test, expect} from '@playwright/test';

test('live diagnostics distinguish no findings, a filtered list and unconnected pins', async ({page})=>{
  await page.goto('/');
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  await expect(canvas).toBeVisible();
  const button=page.getByRole('button',{name:/ERC\/DRC/});
  await button.click();
  const panel=page.getByRole('region',{name:'Проверка схемы'});
  await expect(panel.getByTestId('diagnostic-summary')).toHaveText('Активные правила не нашли ошибок или предупреждений.');
  await expect(panel.getByTestId('diagnostic-last-operation')).toContainText('Последнее действие:');
  await expect(panel.locator('[data-severity]')).toHaveCount(0);
  await button.click();

  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-project').click();
  const bb=await page.getByTestId('gscad-paper-outline').boundingBox();
  await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
  await page.mouse.click(bb.x+bb.width*.35,bb.y+bb.height*.55);
  await page.getByRole('button',{name:'ERC/DRC · Ошибки: 0 · Предупр.: 1',exact:true}).click();
  const row=panel.locator('[data-diagnostic-code="ERC_UNASSIGNED_PIN"]');
  await expect(row).toContainText('Электрические цепи');
  await expect(row).toContainText('R1: выводы без назначенной цепи');
  await expect(row).toContainText('Намеренно свободные выводы можно оставить.');
  await row.getByText('Код проверки').click();
  await expect(row.getByText('ERC_UNASSIGNED_PIN',{exact:true})).toBeVisible();
  await row.getByRole('button',{name:'Выбрать УГО'}).click();
  await expect(page.getByTestId('symbol-R1')).toHaveAttribute('data-selected','true');

  await panel.getByTestId('diagnostic-filter-error').click();
  await expect(panel.getByTestId('diagnostic-filter-error')).toHaveAttribute('aria-pressed','true');
  await expect(panel.getByText('Нет сообщений в выбранном фильтре.')).toBeVisible();
  await expect(panel.getByTestId('diagnostic-summary')).toContainText('Предупреждения: 1');
});

test('live diagnostics report a symbol past the sheet edge and clear it after Undo',async({page})=>{
  await page.goto('/');
  const button=page.getByRole('button',{name:/ERC\/DRC/});
  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('new-project').click();
  const bb=await page.getByTestId('gscad-paper-outline').boundingBox();
  await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
  await page.mouse.click(bb.x+bb.width*.88,bb.y+bb.height*.45);
  await page.getByRole('button',{name:'Файл',exact:true}).click();
  await page.getByTestId('paper-format-A4').click();
  await button.click();

  const row=page.locator('[data-diagnostic-code="DRC_PAPER_OVERFLOW"]');
  await expect(row).toContainText('Оформление схемы');
  await expect(row).toContainText('За пределами листа: 1 УГО');
  await expect(row).toContainText('выберите формат побольше и перепроверьте экспорт');
  await page.getByRole('button',{name:'Отменить',exact:true}).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId('symbol-R1')).toHaveCount(1);
});
