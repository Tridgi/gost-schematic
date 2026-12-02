/** Tauri-only allowlisted commands; the host never accepts JavaScript file paths.
 * withGlobalTauri is configured in ui/desktop/src-tauri/tauri.conf.json.
 * Browser build has no dependency on Tauri APIs and retains JSON downloads.
 */
import type {ProjectFileV2} from '../model/contract';

export type NativeDocumentHandle = {
  handle:string;
  generation:number;
  project_sha256:string;
  filename:string;
};
export type NativeDocumentReply = NativeDocumentHandle & {document:ProjectFileV2};

type Invoke = <T>(command:string,args?:Record<string,unknown>)=>Promise<T>;
function host():Invoke|null {
  if(typeof window==='undefined')return null;
  const target=window as typeof window & {
    __TAURI__?:{core?:{invoke?:Invoke}}
  };
  return target.__TAURI__?.core?.invoke??null;
}
export function nativeDesktopAvailable():boolean {
  return host()!==null;
}
export function nativeOpenProject():Promise<NativeDocumentReply>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_open_project');
}
export function nativeSaveProject(
  previous:NativeDocumentHandle,
  document:ProjectFileV2
):Promise<NativeDocumentReply>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_save_project',{
    handle:previous.handle,expectedGeneration:previous.generation,
    expectedProjectSha256:previous.project_sha256,document
  });
}
export function nativeSaveAsProject(
  document:ProjectFileV2,previous:NativeDocumentHandle|null
):Promise<NativeDocumentReply>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_save_as_project',{
    document,previousHandle:previous?.handle??null,
    expectedGeneration:previous?.generation??null,
    expectedProjectSha256:previous?.project_sha256??null
  });
}
export async function nativeCloseProject(handle:string):Promise<void>{
  const invoke=host();if(!invoke)return;
  await invoke('native_close_project',{handle});
}

/** Python canonical v2 exporter -> verified bytes -> OS native save dialog.
 * No path leaves Rust. This is an explicitly UNVERIFIED-FONT engineering preview.
 */
export async function nativeExportProject(
  document:ProjectFileV2,sheetId:string,format:'svg'|'png300'
):Promise<string>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_export_project',{document,sheetId,format});
}

export type ProjectLink='founder'|'repository'|'releases'|'boosty';
export async function nativeAppVersion():Promise<string>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_app_version');
}
export async function nativeOpenProjectLink(link:ProjectLink):Promise<void>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke('native_open_project_link',{link});
}

export type SignedUpdateStatus={kind:'idle'}|{kind:'downloading';received:number;total:number|null;id?:string;cancelling?:boolean}|{kind:'ready';version:string;token:string}|{kind:'installing'};
async function invokeUpdate<T>(command:string,args?:Record<string,unknown>):Promise<T>{
  const invoke=host();if(!invoke)throw Error('NATIVE_HOST_UNAVAILABLE');
  return invoke<T>(command,args);
}
export const nativeSignedUpdateEnabled=()=>invokeUpdate<boolean>('native_signed_update_enabled');
export const nativeSignedUpdateStatus=()=>invokeUpdate<SignedUpdateStatus>('native_signed_update_status');
export const nativePrepareSignedUpdate=(version:string)=>invokeUpdate<void>('native_prepare_signed_update',{version});
export const nativeCancelSignedDownload=(id:string)=>invokeUpdate<void>('native_cancel_signed_download',{id});
export const nativeDiscardSignedUpdate=()=>invokeUpdate<void>('native_discard_signed_update');
export const nativeInstallSignedUpdate=(token:string,projectSafe:boolean)=>invokeUpdate<void>('native_install_signed_update',{token,projectSafe});

/** Translate exact host error codes without losing diagnostic details. */
export function nativeFileError(operation:'open'|'save'|'export',error:unknown):string|null {
  const code=error instanceof Error?error.message:String(error);
  if(code==='CANCELLED')return null;
  const messages:Record<string,string>={
    SAVE_AS_TARGET_EXISTS:'Файл уже существует. Выберите другое имя.',
    EXPORT_TARGET_EXISTS:'Файл уже существует. Выберите другое имя.',
    EXTERNAL_FILE_CHANGED:'Файл изменён вне редактора. Сохраните копию под другим именем.',
    NATIVE_PROJECT_TOO_LARGE:'Проект превышает допустимый размер файла. Разделите его на несколько проектов.',
    PAYLOAD_TOO_LARGE:'Проект не помещается в запрос обработки. Разделите его на несколько проектов.',
    PROJECT_READ_DENIED:'Не удалось прочитать файл. Проверьте права доступа.',
    TEMP_CREATE_DENIED:'Не удалось создать временный файл. Проверьте права доступа к папке.',
    ATOMIC_WRITE_FAILED:'Не удалось записать файл. Проверьте свободное место и права доступа.',
    ATOMIC_REPLACE_DENIED:'Не удалось заменить файл. Проверьте права доступа и не открыт ли он другой программой.',
    ATOMIC_CREATE_DENIED:'Не удалось создать файл. Проверьте права доступа к папке.',
    STALE_DOCUMENT_CAS:'Версия документа изменилась. Повторите операцию.',
    INVALID_PROJECT_EXTENSION:'Выберите файл проекта с расширением .gscad.json.',
    INVALID_EXPORT_EXTENSION:'Расширение файла не соответствует формату экспорта.',
  };
  const prefix={open:'NATIVE_OPEN_FAILED',save:'NATIVE_SAVE_FAILED',export:'EXPORT_FAILED'}[operation];
  return prefix+': '+(Object.hasOwn(messages,code)?messages[code]:'Не удалось выполнить файловую операцию.')+' ('+code+')';
}
