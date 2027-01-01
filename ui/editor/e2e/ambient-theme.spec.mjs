import { test, expect } from '@playwright/test';

const palettes = {
  dark: {matte: 'rgb(26, 32, 30)', surface: 'rgb(31, 35, 36)', dock: 'rgb(37, 45, 43)', selection: 'rgb(52, 75, 66)', accent: 'rgb(184, 211, 199)'},
  light: {matte: 'rgb(207, 217, 213)', surface: 'rgb(238, 242, 240)', dock: 'rgb(227, 234, 231)', selection: 'rgb(201, 217, 214)', accent: 'rgb(49, 92, 80)'},
};

test('Industrial Ambient themes reach shell and portals without tinting the drawing', async ({page}) => {
  await page.goto('/');
  const canvas = page.getByTestId('gscad-signed-svg-canvas');
  await expect(canvas).toBeVisible();
  const whitePaper = canvas.locator('rect[fill="#ffffff"]').first();
  const wires = canvas.locator('.electric-wires');
  await expect(whitePaper).toHaveCSS('fill', 'rgb(255, 255, 255)');
  await expect(wires).toHaveCSS('stroke', 'rgb(34, 121, 158)');

  for (const [scheme, colors] of Object.entries(palettes)) {
    if (scheme === 'light') await page.getByTestId('toggle-theme').click();
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme);
    await expect(page.locator('.gscad-header')).toHaveCSS('background-color', colors.surface);
    await expect(page.locator('.gscad-dock').first()).toHaveCSS('background-color', colors.dock);
    await expect(canvas.locator(':scope > rect[width="100%"][height="100%"]')).toHaveCSS('fill', colors.matte);
    await expect(whitePaper).toHaveCSS('fill', 'rgb(255, 255, 255)');
    await expect(wires).toHaveCSS('stroke', 'rgb(34, 121, 158)');

    await page.getByRole('button', {name:'Файл', exact:true}).click();
    await expect(page.getByRole('menu')).toHaveCSS('background-color', colors.surface);
    await page.keyboard.press('Escape');
    await page.getByRole('button', {name:'Настройки', exact:true}).click();
    const modal = page.getByRole('dialog', {name:'Настройки интерфейса'});
    await expect(modal).toHaveCSS('background-color', colors.surface);
    const reset = modal.getByRole('button', {name:'Сбросить панели'});
    await expect(reset).toHaveCSS('background-color', colors.selection);
    await expect(reset).toHaveCSS('color', colors.accent);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  }
});
