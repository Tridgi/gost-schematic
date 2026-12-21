import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {resolveShellShortcut as k} from './shortcuts.ts';
test('V W H T select tools outside text fields',()=>{
 for(const [key,expected] of [['v','select'],['W','wire'],['h','pan'],['T','text']] as const)
   assert.equal(k({key}),expected);
});
test('editing blocks bare shortcuts, but Ctrl+K command palette still opens',()=>{
 assert.equal(k({key:'w'},{editable:true}),null);
 assert.equal(k({key:'k',ctrlKey:true},{editable:true}),'palette');
 assert.equal(k({key:'e',ctrlKey:true},{editable:true}),'export');
 assert.equal(k({key:'z',ctrlKey:true},{editable:true}),null);
 assert.equal(k({key:'s',ctrlKey:true},{editable:true}),null);
});
test('Ctrl+S/Z/Shift+Z/Y and Meta shortcuts in canvas focus',()=>{
 assert.equal(k({key:'s',ctrlKey:true}),'save');
 assert.equal(k({key:'s',ctrlKey:true,shiftKey:true}),'saveAs');
 assert.equal(k({key:'S',metaKey:true,shiftKey:true}),'saveAs');
 assert.equal(k({key:'s',ctrlKey:true,shiftKey:true},{editable:true}),null);
 assert.equal(k({key:'z',ctrlKey:true}),'undo');
 assert.equal(k({key:'z',ctrlKey:true,shiftKey:true}),'redo');
 assert.equal(k({key:'y',ctrlKey:true}),'redo');
 assert.equal(k({key:'k',metaKey:true}),'palette');
});
test('never steal IME, active dialog, alt chords, repeat or consumed events',()=>{
 assert.equal(k({key:'w',isComposing:true}),null);
 assert.equal(k({key:'w',repeat:true}),null);
 assert.equal(k({key:'w',defaultPrevented:true}),null);
 assert.equal(k({key:'w',altKey:true}),null);
 assert.equal(k({key:'w'},{dialogOpen:true}),null);
 assert.equal(k({key:'k',ctrlKey:true},{dialogOpen:true}),null);
 assert.equal(k({key:'W',shiftKey:true}),null);
});
test('Russian tool keys work with a physical code and with key alone',()=>{
 for(const [key,code,action] of [
   ['м','KeyV','select'],['Ц','KeyW','wire'],['р','KeyH','pan'],
   ['Е','KeyT','text'],['о','KeyJ','junction']
 ] as const){
   assert.equal(k({key,code}),action);
   assert.equal(k({key}),action);
   assert.equal(k({key,code},{editable:true}),null);
 }
});
test('Russian command keys preserve native text editing',()=>{
 for(const command of [{ctrlKey:true},{metaKey:true}]){
   for(const [key,action] of [['ы','save'],['Я','undo'],['н','redo']] as const){
     assert.equal(k({key,...command}),action);
     assert.equal(k({key,...command},{editable:true}),null);
   }
   assert.equal(k({key:'Я',shiftKey:true,...command}),'redo');
   assert.equal(k({key:'Я',shiftKey:true,...command},{editable:true}),null);
   assert.equal(k({key:'Ы',shiftKey:true,...command}),'saveAs');
   assert.equal(k({key:'Ы',code:'KeyS',shiftKey:true,...command}),'saveAs');
   assert.equal(k({key:'Ы',shiftKey:true,...command},{editable:true}),null);
   assert.equal(k({key:'л',...command},{editable:true}),'palette');
   assert.equal(k({key:'у',...command},{editable:true}),'export');
 }
});
test('physical code supports alternate Cyrillic layouts without breaking Latin keys',()=>{
 assert.equal(k({key:'ш',code:'KeyW'}),'wire');
 assert.equal(k({key:'z',code:'KeyY',ctrlKey:true}),'undo');
 assert.equal(k({key:'Dead',code:'KeyT'}),null);
 assert.equal(k({key:'ц',code:'KeyW',isComposing:true}),null);
});
test('Ctrl+A selects all and Ctrl+D duplicates without stealing text editing',()=>{
 for(const command of [{ctrlKey:true},{metaKey:true}]){
   for(const [key,code,action] of [
     ['a','KeyA','selectAll'],['ф','KeyA','selectAll'],
     ['d','KeyD','duplicate'],['в','KeyD','duplicate']
   ] as const){
     assert.equal(k({key,code,...command}),action);
     assert.equal(k({key,...command}),action);
     assert.equal(k({key,code,...command},{editable:true}),null);
   }
   assert.equal(k({key:'a',shiftKey:true,...command}),null);
   assert.equal(k({key:'d',shiftKey:true,...command}),null);
 }
});
test('Ctrl+C/V copy and paste, F2 opens properties, text editing stays native',()=>{
  for(const command of [{ctrlKey:true},{metaKey:true}]){
    for(const [key,code,action] of [
      ['c','KeyC','copy'],['с','KeyC','copy'],
      ['v','KeyV','paste'],['м','KeyV','paste']
    ] as const){
      assert.equal(k({key,code,...command}),action);
      assert.equal(k({key,...command}),action);
      assert.equal(k({key,code,...command},{editable:true}),null);
    }
    assert.equal(k({key:'c',shiftKey:true,...command}),null);
    assert.equal(k({key:'v',shiftKey:true,...command}),null);
  }
  assert.equal(k({key:'F2'}),'properties');
  assert.equal(k({key:'F2',code:'F2'}),'properties');
  assert.equal(k({key:'F2'},{editable:true}),null);
  assert.equal(k({key:'F2',shiftKey:true}),null);
  assert.equal(k({key:'F2'},{dialogOpen:true}),null);
  assert.equal(k({key:'F2',ctrlKey:true}),null);
});
test('leave navigation keys and compound system shortcuts alone',()=>{
  for(const key of ['Tab','Escape','Enter',' ','ArrowDown','Home','End','constructor']){
    assert.equal(k({key}),null);
  }
  assert.equal(k({key:'л',ctrlKey:true,metaKey:true}),null);
  assert.equal(k({key:'ц',altKey:true,ctrlKey:true}),null);
  assert.equal(k({key:'л',ctrlKey:true},{dialogOpen:true}),null);
});
