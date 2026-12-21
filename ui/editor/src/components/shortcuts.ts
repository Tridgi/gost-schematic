/** Safe shortcuts for a native CAD shell. Never interpret typing as a tool command. */
export type ShortcutAction = 'palette'|'export'|'save'|'saveAs'|'selectAll'|'duplicate'|'copy'|'paste'|'properties'|'undo'|'redo'|'select'|'wire'|'pan'|'text'|'junction';
export type KeyLike = {
  key:string;code?:string;ctrlKey?:boolean;metaKey?:boolean;altKey?:boolean;shiftKey?:boolean;
  repeat?:boolean;isComposing?:boolean;defaultPrevented?:boolean;
};
// WebViews may omit KeyboardEvent.code. Fall back to the standard ЙЦУКЕН layout.
const russianKeys = new Map(Object.entries({
  м:'v', ц:'w', р:'h', е:'t', о:'j', л:'k', у:'e', ы:'s', я:'z', н:'y', ф:'a', в:'d', с:'c'
}));
const toolKeys = new Map<string,ShortcutAction>([
  ['v','select'], ['w','wire'], ['h','pan'], ['t','text'], ['j','junction']
]);

export function shortcutKey(e:KeyLike):string {
  const key=e.key.toLowerCase();
  // Preserve Latin key labels on layouts such as QWERTZ and AZERTY.
  if(!/^[а-яё]$/u.test(key))return key;
  if(e.code && /^Key[A-Z]$/.test(e.code))return e.code.slice(3).toLowerCase();
  return russianKeys.get(key)??key;
}

export function resolveShellShortcut(e:KeyLike,{editable=false,dialogOpen=false}: {editable?:boolean;dialogOpen?:boolean}={}):ShortcutAction|null {
  if(e.defaultPrevented||e.isComposing||e.repeat||e.altKey||dialogOpen||
     (e.ctrlKey&&e.metaKey)) return null;
  const key=shortcutKey(e);
  const command=!!(e.ctrlKey||e.metaKey);
  if(command){
    if(key==='k'&&!e.shiftKey)return 'palette'; // even from a typed inspector field
    if(key==='e'&&!e.shiftKey)return 'export';
    // Don't save stale inspector drafts or undo native text edits.
    if(editable)return null;
    if(key==='s')return e.shiftKey?'saveAs':'save';
    if(key==='a'&&!e.shiftKey)return 'selectAll';
    if(key==='d'&&!e.shiftKey)return 'duplicate';
    if(key==='c'&&!e.shiftKey)return 'copy';
    if(key==='v'&&!e.shiftKey)return 'paste';
    if(key==='z')return e.shiftKey?'redo':'undo';
    if(key==='y'&&!e.shiftKey)return 'redo';
    return null;
  }
  if(editable||e.shiftKey)return null;
  if(key==='f2')return 'properties';
  return toolKeys.get(key)??null;
}
