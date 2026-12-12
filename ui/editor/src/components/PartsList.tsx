import {useMemo,useState} from 'react';
import {Badge,Button,Group,Modal,NativeSelect,Stack,Table,Text,TextInput} from '@mantine/core';
import {Download,Search} from 'lucide-react';
import type {ProjectFileV2} from '../model/contract';
import {library} from '../authoring/library';

type Props={
  file:ProjectFileV2;
  onSelect:(sheetId:string,instanceId:string)=>void;
  onClose:()=>void;
};
type Item={
  refdes:string; partId:string; name:string; value:string;
  sheetId:string; sheetName:string; instanceId:string;
};
type Row={key:string; name:string; value:string; items:Item[]};

const partNames=new Map(library.map(entry=>[entry.part.id,entry.name]));
partNames.set('reference.connector.x1','Разъём X1');
partNames.set('reference.connector.x2','Разъём X2');
partNames.set('reference.tl494cn','ШИМ-контроллер TL494CN');
const natural=new Intl.Collator('ru',{numeric:true});
const normalize=(text:string)=>text.toLocaleLowerCase('ru').replaceAll('ё','е');

function placedItems({project}:ProjectFileV2){
  const components=new Map(project.components.map(c=>[c.id,c]));
  const items:Item[]=[];
  for(const sheet of project.sheets){
    for(const instance of sheet.instances){
      const c=components.get(instance.component_id);
      if(!c)continue;
      items.push({
        refdes:c.refdes,partId:c.part_id,name:partNames.get(c.part_id)??c.part_id,value:c.value,
        sheetId:sheet.id,sheetName:sheet.name,instanceId:instance.id
      });
    }
  }
  return items.sort((a,b)=>natural.compare(a.refdes,b.refdes));
}

function matchingRows(items:Item[],sheetId:string,query:string){
  const terms=normalize(query).trim().split(/\s+/);
  const rows=new Map<string,Row>();
  for(const item of items){
    if(sheetId&&item.sheetId!==sheetId)continue;
    const {name,value,refdes,partId,sheetName}=item;
    const text=normalize([refdes,name,partId,value,sheetName].join(' '));
    if(!terms.every(term=>text.includes(term)))continue;
    // Keep distinct part IDs and exact values. Case can change the SI multiplier.
    const key=JSON.stringify([partId,value]);
    const row=rows.get(key)??{key,name,value,items:[]};
    row.items.push(item);
    rows.set(key,row);
  }
  return Array.from(rows.values());
}

const sheetNames=(row:Row)=>Array.from(new Set(row.items.map(item=>item.sheetName))).join(', ');

// Spreadsheet programs may evaluate quoted fields, even after leading spaces
// or invisible control characters. Neutralize formula prefixes before CSV quoting.
function csvCell(value:string){
  const unsafe=/^[\p{Z}\p{C}]*[=+@\-＝＋＠－]/u.test(value)||/^[\t\r\n]/.test(value);
  return '"'+(unsafe?"'":'')+value.replaceAll('"','""')+'"';
}
function downloadCsv(rows:Row[]){
  const records=[
    ['Поз. обозначение','Наименование','Номинал','Количество','Листы','Статус'],
    ...rows.map(row=>[
      row.items.map(i=>i.refdes).join(', '),row.name,row.value,String(row.items.length),
      sheetNames(row),'DRAFT'
    ])
  ];
  const csv=records.map(record=>record.map(csvCell).join(';')).join('\r\n')+'\r\n';
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='gost-schematic-parts.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function PartsList({file,onSelect,onClose}:Props){
  const [query,setQuery]=useState('');
  const [sheetId,setSheetId]=useState('');
  const items=useMemo(()=>placedItems(file),[file]);
  const rows=useMemo(()=>matchingRows(items,sheetId,query),[items,sheetId,query]);
  const count=rows.reduce((n,row)=>n+row.items.length,0);
  const filtered=!!(sheetId||query.trim());
  return <Modal opened centered size="56rem" title="Перечень элементов" onClose={onClose}
    closeButtonProps={{'aria-label':'Закрыть перечень'}}>
    <Stack gap="sm">
      <Group gap="xs">
        <Badge color="orange" variant="light">DRAFT</Badge>
        <Text size="sm" c="dimmed" role="status">Элементов {count} из {items.length} · Групп {rows.length}</Text>
      </Group>
      <Group gap="xs" align="end">
        <TextInput data-autofocus type="search" label="Поиск по перечню" style={{flex:'2 1 240px'}}
          leftSection={<Search size={16}/>} placeholder="Обозначение, тип или номинал"
          value={query} onChange={event=>setQuery(event.currentTarget.value)}/>
        <NativeSelect label="Лист" style={{flex:'1 1 160px',minWidth:0}} value={sheetId}
          onChange={event=>setSheetId(event.currentTarget.value)}
          data={[{value:'',label:'Все листы'},...file.project.sheets.map(s=>({value:s.id,label:s.name}))]}/>
        <Button variant="subtle" disabled={!filtered} onClick={()=>{setQuery('');setSheetId('');}}>Сбросить</Button>
      </Group>
      {rows.length>0?<div style={{maxHeight:'46dvh',overflow:'auto',border:'1px solid var(--gscad-line)',borderRadius:8}}>
        <Table stickyHeader verticalSpacing="xs" horizontalSpacing="sm" highlightOnHover
          aria-label="Группы элементов" style={{minWidth:580,tableLayout:'fixed',overflowWrap:'anywhere'}}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w="25%">Обозначения</Table.Th><Table.Th w="30%">Наименование</Table.Th>
              <Table.Th w="16%">Номинал</Table.Th><Table.Th w="11%" ta="right">Кол-во</Table.Th>
              <Table.Th w="18%">Листы</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(row=><Table.Tr key={row.key}>
              <Table.Td>
                <Group gap={4}>
                  {row.items.map(i=><Button key={i.instanceId} variant="light" size="compact-sm"
                    title={'Показать на листе «'+i.sheetName+'»'} style={{maxWidth:'100%'}}
                    onClick={()=>{onSelect(i.sheetId,i.instanceId);onClose();}}>{i.refdes}</Button>)}
                </Group>
              </Table.Td>
              <Table.Td title={row.items[0].partId}>{row.name}</Table.Td>
              <Table.Td>{row.value||'—'}</Table.Td>
              <Table.Td ta="right">{row.items.length}</Table.Td>
              <Table.Td>{sheetNames(row)}</Table.Td>
            </Table.Tr>)}
          </Table.Tbody>
        </Table>
      </div>:<Text size="sm" ta="center" py="xl" c="dimmed">
        {items.length?'Совпадений нет. Измените запрос или выберите другой лист.':'Добавьте элементы на схему, чтобы составить перечень.'}
      </Text>}
      <Group justify="space-between">
        <Text size="xs" c="dimmed">Нажмите обозначение, чтобы перейти к элементу.</Text>
        <Button leftSection={<Download size={16}/>} disabled={!rows.length} onClick={()=>downloadCsv(rows)}>
          {filtered?'Скачать выборку CSV':'Скачать CSV'}
        </Button>
      </Group>
    </Stack>
  </Modal>;
}
