import {test,expect} from '@playwright/test';

async function verifyLayout(page){
  const labels=page.locator('.cad-component-labels text');
  const issues=await labels.evaluateAll(nodes=>{
    const paper=document.querySelector('[data-testid="gscad-paper-outline"]').getBoundingClientRect();
    const obstacles=Array.from(document.querySelectorAll('.symbol-ugo > g, .physical-pin-markers circle, .electric-wires line'),
      el=>el.getBoundingClientRect());
    const errors=[];
    for(const node of nodes){
      const b=node.getBoundingClientRect();
      if(b.left<paper.left||b.top<paper.top||b.right>paper.right||b.bottom>paper.bottom)
        errors.push('Outside paper: '+node.textContent);
      if(obstacles.some(o=>b.left<o.right&&b.right>o.left&&b.top<o.bottom&&b.bottom>o.top))
        errors.push('Overlap: '+node.textContent);
      if(getComputedStyle(node).pointerEvents!=='none')
        errors.push('Pointer intercepted: '+node.textContent);
      obstacles.push(b);
    }
    return errors;
  });
  expect(issues).toEqual([]);
}

test('canvas labels follow property edits and Russian К rotation without capturing clicks',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-new').click();
  const canvas=page.getByTestId('gscad-signed-svg-canvas');
  const paper=page.getByTestId('gscad-paper-outline');
  await expect(paper).toBeVisible();
  await page.getByTestId('catalog-item-symbol/resistor.fixed').click();
  const box=await paper.boundingBox();
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  const ref=page.locator('.cad-component-labels [data-label="refdes"]');
  const value=page.locator('.cad-component-labels [data-label="value"]');
  await expect(ref).toHaveText('R1');
  await expect(value).toHaveText('1к');
  await page.getByTestId('inspector-nominal').fill('220 Ом');
  await page.getByTestId('inspector-nominal').press('Enter');
  await expect(value).toHaveText('220 Ом');
  await verifyLayout(page);
  await page.getByRole('button',{name:'Масштаб'}).click();
  await page.getByText('200%',{exact:true}).click();
  const resistor=page.getByTestId('symbol-R1');
  await expect.poll(async()=>(await resistor.boundingBox()).width).toBeGreaterThan(100);
  const body=await resistor.boundingBox();
  await page.mouse.click(body.x+body.width/2,body.y);
  await expect(resistor).toHaveAttribute('data-selected','true');
  await canvas.dispatchEvent('keydown',{key:'к',code:'KeyR',bubbles:true,cancelable:true});
  await expect.poll(async()=>(await resistor.boundingBox()).height).toBeGreaterThan(100);
  await expect(value).toHaveText('220 Ом');
  await verifyLayout(page);
});

test('dense demo labels leave room for nearby symbols and fall back to pin tooltips',async({page})=>{
  await page.goto('/');
  await page.getByTestId('start-demo').click();
  await expect(page.locator('.cad-component-labels [data-label="refdes"]').first()).toBeVisible();
  await expect(page.locator('.physical-pin-markers circle title').first()).toContainText('Вывод');
  await verifyLayout(page);
});
