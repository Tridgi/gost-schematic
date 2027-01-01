import { test, expect } from '@playwright/test';

test('compact menu and export stay legible; modal close has a name', async ({page}) => {
  for (const width of [900,768,640]) {
    await page.setViewportSize({width,height:620});
    await page.goto('/');
    await expect(page.getByTestId('gscad-signed-svg-canvas')).toBeVisible();
    const nav = page.getByTestId('project-toolbar');
    const menus = ['Файл','Правка','Справка','Экспорт'];
    for (const name of menus) {
      const control = nav.getByRole('button',{name,exact:true});
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      if (name!=='Экспорт') {
        expect(await control.locator('.mantine-Button-label').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
    await expect(nav.getByText('Пример: светодиод от 5 В',{exact:true})).toHaveAttribute('title','Пример: светодиод от 5 В');
    await expect(page.getByTestId('status-bar')).toContainText('Привязка: вкл.');
    await nav.getByRole('button',{name:'Настройки',exact:true}).click();
    const dialog = page.getByRole('dialog',{name:'Настройки интерфейса'});
    await dialog.getByRole('button',{name:'Закрыть окно',exact:true}).click();
    await expect(dialog).toBeHidden();
    await nav.getByRole('button',{name:'Экспорт',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'Экспорт схемы'})).toBeVisible();
  }
});
