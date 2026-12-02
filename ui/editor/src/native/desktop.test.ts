import test from 'node:test';
import type {ProjectFileV2} from '../model/contract';
import assert from 'node:assert/strict';
import {
 nativeDesktopAvailable,nativeOpenProject,nativeSaveProject,
 nativeSaveAsProject,nativeCloseProject,nativeExportProject,nativeFileError
} from './desktop.ts';

test('R4 JS invokes only allowlisted opaque native document handles, never file paths/shell',async()=>{
 assert.equal(nativeDesktopAvailable(),false);
 const fake={format:'gscad-project',format_version:2,project:{id:'p'},workspace:{}} as unknown as ProjectFileV2;
 const known={handle:'opaque-session-uuid',generation:8,project_sha256:'a'.repeat(64),filename:'safe.gscad.json'};
 const calls:Array<{command:string;args?:Record<string,unknown>}>=[];
 Object.defineProperty(globalThis,'window',{configurable:true,value:{
  __TAURI__:{core:{invoke:async(command:string,args?:Record<string,unknown>)=>{
   calls.push({command,args});
   return {...known,document:fake};
  }}}
 }});
 try{
  assert.equal(nativeDesktopAvailable(),true);
  await nativeOpenProject();
  await nativeSaveProject(known,fake);
  await nativeSaveAsProject(fake,known);
  await nativeCloseProject(known.handle);
  await nativeExportProject(fake,'sheet-1','svg');
  assert.deepEqual(calls.map(c=>c.command),[
   'native_open_project','native_save_project','native_save_as_project','native_close_project',
   'native_export_project'
  ]);
  assert.deepEqual(calls[1].args,{
   handle:known.handle,expectedGeneration:8,expectedProjectSha256:'a'.repeat(64),
   document:fake
  });
  assert.deepEqual(calls[2].args,{
   document:fake,previousHandle:known.handle,
   expectedGeneration:8,expectedProjectSha256:'a'.repeat(64)
  });
  assert.deepEqual(calls[3].args,{handle:known.handle});
  assert.deepEqual(calls[4].args,{document:fake,sheetId:'sheet-1',format:'svg'});
  for(const item of calls){
   assert.equal(JSON.stringify(item.args??{}).includes('path'),false);
   assert.equal(JSON.stringify(item.args??{}).includes('commandLine'),false);
  }
 }finally{
  Reflect.deleteProperty(globalThis,'window');
 }
});

test('R75 file cancellation is neutral; failures retain exact code and Russian explanation',()=>{
 for(const operation of ['open','save','export'] as const){
  assert.equal(nativeFileError(operation,'CANCELLED'),null);
  assert.equal(nativeFileError(operation,new Error('CANCELLED')),null);
  assert.match(nativeFileError(operation,'PROJECT_READ_DENIED')!,/Проверьте права доступа.*PROJECT_READ_DENIED/);
  assert.match(nativeFileError(operation,'UNKNOWN_FAILURE')!,/Не удалось.*UNKNOWN_FAILURE/);
 }
 assert.match(nativeFileError('save','SAVE_AS_TARGET_EXISTS')!,/^NATIVE_SAVE_FAILED: Файл уже существует/);
 assert.match(nativeFileError('export','EXPORT_TARGET_EXISTS')!,/^EXPORT_FAILED: Файл уже существует/);
 assert.match(nativeFileError('save','EXTERNAL_FILE_CHANGED')!,/Сохраните копию/);
 assert.match(nativeFileError('save','NATIVE_PROJECT_TOO_LARGE')!,/превышает допустимый размер файла.*NATIVE_PROJECT_TOO_LARGE/);
 assert.match(nativeFileError('open','PAYLOAD_TOO_LARGE')!,/не помещается в запрос обработки.*PAYLOAD_TOO_LARGE/);
});
