import {useState} from 'react';
import {Button,Group,Modal,NativeSelect,Stack,Text,TextInput} from '@mantine/core';
import type {PointUm,ProjectFileV2,SheetText} from '../model/contract';
import {formatMillimetres,parseMillimetres} from './inspector-units';

type Props={
  mode:'rename'|'texts'|{at:PointUm};
  file:ProjectFileV2;
  onRename:(projectName:string,sheetName:string)=>void;
  onWrite:(text:string,at:PointUm,height:number,id?:string)=>void;
  onDelete:(id:string)=>void;
  onClose:()=>void;
};

// Common ГОСТ 2.304-81 heights in µm. Keep custom heights on imported sheets.
const heights=[2500,3500,5000,7000,10000,14000,20000,28000,40000];
const mm=(um:number)=>formatMillimetres(um).replace(/\.?0+$/,'').replace('.',',');
const messages=new Map([
  ['DUPLICATE_SHEET_NAME','Лист с таким названием уже есть. Укажите другое название.'],
  ['LAYER_NOT_EDITABLE','Слой надписи заблокирован.'],
  ['UNKNOWN_TEXT','Надпись больше не существует. Закройте окно и снова откройте список.'],
  ['STALE_REVISION','Проект изменился. Откройте окно заново и проверьте данные.']
]);

function draft(item?:SheetText,at:PointUm=[0,0]){
  const [x,y]=item?.at_um??at;
  return {text:item?.text??'',x:mm(x),y:mm(y),height:item?.height_um??3500};
}

export function DocumentDialog({mode,file,onRename,onWrite,onDelete,onClose}:Props){
  const sheet=file.project.sheets.find(s=>s.id===file.workspace.active_sheet_id);
  const items=sheet?.texts??[];
  const [id,setId]=useState(mode==='texts'?items[0]?.id:undefined);
  const selected=items.find(t=>t.id===id);
  const [projectName,setProjectName]=useState(file.project.title);
  const [sheetName,setSheetName]=useState(sheet?.name??'');
  const [fields,setFields]=useState(()=>draft(selected,typeof mode==='object'?mode.at:undefined));
  const [error,setError]=useState('');
  const [deleting,setDeleting]=useState(false);
  const rename=mode==='rename',editing=mode==='texts';
  const empty=editing&&!selected;
  const locked=!!selected&&!!sheet?.layers.find(l=>l.id===selected.layer_id)?.locked;
  const x=parseMillimetres(fields.x),y=parseMillimetres(fields.y);
  const outside=sheet&&x.ok&&y.ok&&(x.um<0||y.um<0||x.um>sheet.frame.size_um[0]||y.um>sheet.frame.size_um[1]);
  const changed=selected&&(selected.text!==fields.text||!x.ok||!y.ok||
    selected.at_um[0]!==x.um||selected.at_um[1]!==y.um||selected.height_um!==fields.height);
  const title=rename?'Названия проекта и листа':editing?'Надписи на листе':'Новая надпись';

  function apply(action:()=>void){
    try{action();}
    catch(reason){
      const code=reason instanceof Error?reason.message:String(reason);
      setError(messages.get(code)??'Изменения не применены. '+code);
      setDeleting(false);
      return;
    }
    onClose();
  }
  function save(){
    if(!sheet||empty||locked||deleting)return;
    if(rename){
      if(!projectName.trim()||!sheetName.trim())return setError('Введите названия проекта и листа.');
      apply(()=>onRename(projectName.trim(),sheetName.trim()));
      return;
    }
    if(!fields.text.trim())return setError('Введите текст надписи.');
    if(!x.ok||!y.ok)return setError('Введите координаты в миллиметрах, не более трёх знаков после запятой.');
    apply(()=>onWrite(fields.text.trim(),[x.um,y.um],fields.height,id));
  }

  return <Modal opened centered title={title} onClose={onClose} closeButtonProps={{'aria-label':'Закрыть'}}>
    <form onSubmit={event=>{event.preventDefault();save();}} onChange={()=>setError('')}
      onKeyDown={event=>{
        if((event.ctrlKey||event.metaKey)&&event.code==='KeyS')event.preventDefault();
      }}>
      <Stack gap="sm">
        {!sheet?<Text role="alert">Активный лист не найден.</Text>:rename?<>
          <TextInput label="Название проекта" data-autofocus maxLength={256} value={projectName}
            onChange={event=>setProjectName(event.currentTarget.value)}/>
          <TextInput label="Название листа" maxLength={256} value={sheetName}
            onChange={event=>setSheetName(event.currentTarget.value)}/>
        </>:empty?<Text size="sm">На этом листе пока нет надписей. Выберите «Текст» и укажите место на листе.</Text>:<>
          {editing&&<NativeSelect label="Выберите надпись" value={id} disabled={changed||deleting}
            data={items.map((item,index)=>({value:item.id,label:(index+1)+'. '+item.text}))}
            onChange={event=>{
              const next=items.find(t=>t.id===event.currentTarget.value);
              if(next){setId(next.id);setFields(draft(next));}
            }}/>}
          {changed&&items.length>1&&!deleting&&<Group justify="space-between">
            <Text size="xs">Сохраните или сбросьте правки перед выбором другой надписи.</Text>
            <Button size="compact-sm" variant="subtle" type="button"
              onClick={()=>{setFields(draft(selected));setError('');}}>Сбросить правки</Button>
          </Group>}
          <TextInput label="Текст надписи" data-autofocus maxLength={256} value={fields.text}
            readOnly={locked||deleting} onChange={event=>setFields({...fields,text:event.currentTarget.value})}/>
          <NativeSelect label="Высота букв, мм" value={String(fields.height)} disabled={locked||deleting}
            data={Array.from(new Set([...heights,selected?.height_um??3500])).sort((a,b)=>a-b)
              .map(h=>({value:String(h),label:mm(h)}))}
            onChange={event=>setFields({...fields,height:Number(event.currentTarget.value)})}/>
          <Group grow wrap="nowrap">
            {(['x','y'] as const).map(axis=><TextInput key={axis} label={axis.toUpperCase()+', мм'}
              inputMode="decimal" maxLength={24} readOnly={locked||deleting} value={fields[axis]}
              onChange={event=>setFields({...fields,[axis]:event.currentTarget.value})}/>)}
          </Group>
          <Text size="xs" c="dimmed">Координаты отсчитываются от левого верхнего угла листа.</Text>
          {outside&&<Text size="sm" role="status" c="var(--gscad-warn)">Начало надписи находится за пределами листа.</Text>}
          {locked&&<Text size="sm" role="status">Слой заблокирован. Надпись доступна только для чтения.</Text>}
        </>}
        {error&&<Text size="sm" role="alert" c="var(--gscad-error)" style={{overflowWrap:'anywhere'}}>{error}</Text>}
        {deleting&&selected?<Stack gap="xs">
          <Text size="sm" role="alert" style={{overflowWrap:'anywhere'}}>Удалить надпись «{selected.text}»?</Text>
          <Group justify="flex-end">
            <Button type="button" variant="default" onClick={()=>setDeleting(false)}>Оставить</Button>
            <Button type="button" color="red" onClick={()=>apply(()=>onDelete(selected.id))}>Подтвердить удаление</Button>
          </Group>
        </Stack>:<Group justify="flex-end" gap="xs">
          {selected&&!locked&&<Button type="button" color="red" variant="subtle" mr="auto"
            onClick={()=>{setError('');setDeleting(true);}}>Удалить</Button>}
          <Button type="button" variant="default" onClick={onClose}>
            {empty||locked||!sheet?'Закрыть окно':'Отмена'}
          </Button>
          {!empty&&!locked&&sheet&&<Button type="submit" disabled={editing&&!changed}>
            {rename||editing?'Сохранить':'Добавить'}
          </Button>}
        </Group>}
      </Stack>
    </form>
  </Modal>;
}
