import test from 'node:test';
import assert from 'node:assert/strict';
import {SkillsClient} from '@modelcontextprotocol/client/ext/skills';
import {makeExample, withEditor} from './client.mjs';

test('pinned 2026-07-28 discovery, verified Skills and editable JSON round trip', () =>
  withEditor(async (call, client) => {
    assert.equal(client.getProtocolEra(), 'modern');
    assert.ok((await client.discover()).supportedVersions.includes('2026-07-28'));
    const skills = new SkillsClient(client);
    assert.ok(skills.supported);
    const {skills: [entry]} = await skills.list();
    const skill = await skills.read(entry);
    assert.equal(skill.verified, true);
    assert.match(skill.body, /project_new/);
    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 23);
    assert.equal(tools.find(t => t.name === "catalog_search").annotations.readOnlyHint, true);
    assert.match(skill.body, /catalog_search/);
    const {handle, revision, document} = await makeExample(call);
    assert.equal(revision, 3);
    assert.equal(document.project.sheets[0].wires.length, 1);
    assert.deepEqual(document.project.components.map(c => c.refdes), ['R1', 'C1']);
    const copy = await call('project_open', {json: JSON.stringify(document)});
    assert.notEqual(copy.handle, handle);
    assert.equal(copy.revision, 0);
    assert.deepEqual((await call('project_export', {handle: copy.handle})).document, document);
    await assert.rejects(call('project_close', {handle, revision: 1}), /STALE_REVISION/);
    await call('project_close', {handle, revision});
    await assert.rejects(call('project_info', {handle}), /UNKNOWN_HANDLE/);
    assert.equal((await call('project_info', {handle: copy.handle})).revision, 0);
  }));

test('CAS, rejected edits, properties, geometry, sheets and undo history', () =>
  withEditor(async call => {
    const {handle} = await call('project_new');
    const edit = (name, revision, params = {}) => call(name, {handle, revision, ...params});
    await assert.rejects(edit('undo', 0), /EMPTY_HISTORY/);
    await assert.rejects(edit('place', 0, {symbol_id: 'missing', origin_um: [0,0]}), /UNKNOWN_SYMBOL/);
    const {component_id, instance_id} = await edit('place', 0, {
      symbol_id: 'symbol/resistor.fixed', origin_um: [90000,90000]
    });
    await assert.rejects(edit('rotate', 0, {component_id}), /STALE_REVISION/);
    await edit('rotate', 1, {component_id});
    await edit('move', 2, {component_id, origin_um: [100000,120000]});
    await edit('set_property', 3, {instance_id, key: 'value', value: '10к'});
    await edit('set_property', 4, {instance_id, key: 'refdes', value: 'R9'});
    const {sheet_id} = await edit('add_sheet', 5);
    await edit('select_sheet', 6, {sheet_id});
    await edit('set_paper', 7, {paper: 'A4'});
    assert.equal((await edit('undo', 8)).revision, 9);
    assert.equal((await call('project_info', {handle})).sheets[1].paper, 'A3 landscape');
    await assert.rejects(edit('redo', 7), /STALE_REVISION/);
    assert.equal((await edit('redo', 9)).revision, 10);
    const {sheets, components, active_sheet_id} = await call('project_info', {handle});
    assert.equal(active_sheet_id, sheet_id);
    assert.equal(sheets[1].paper, 'A4 landscape');
    assert.equal(sheets[0].instances[0].rotation_deg, 90);
    assert.deepEqual(sheets[0].instances[0].origin_um, [100000,120000]);
    assert.equal(components[0].value, '10к');
    assert.equal(components[0].refdes, 'R9');
  }));

test('legacy stdio and strict import reject duplicate keys, paths and source-locked data', () =>
  withEditor(async (call, client) => {
    assert.equal(client.getProtocolEra(), 'legacy');
    await assert.rejects(call('project_open', {json: '{"a":1,"a":2}'}), /DUPLICATE_JSON_KEY/);
    await assert.rejects(call('project_open', {path: '/tmp/project.json'}));
    const {handle} = await call('project_new');
    const {document} = await call('project_export', {handle});
    document.project.provenance.status = 'source';
    await assert.rejects(call('project_open', {json: JSON.stringify(document)}), /SOURCE_SHA_MISMATCH/);
  }, 'legacy'));

test('wire edits fail atomically and deletions can be undone', () =>
  withEditor(async call => {
    const {handle, revision} = await makeExample(call);
    const {sheets, components} = await call('project_info', {handle});
    const wire = sheets[0].wires[0];
    const ref = {handle, revision};
    const segment = {wire_id: wire.id, segment_id: wire.segments[0].id};
    const component_id = components[0].id;
    await assert.rejects(call('delete_component', {...ref, component_id}), /REROUTE_REQUIRED/);
    await assert.rejects(call('create_junction', {...ref, segments: [segment, segment]}), /JUNCTION_DEGREE/);
    await assert.rejects(call('move_segment', {...ref, ...segment, delta_um: 5000}));
    assert.equal((await call('project_info', {handle})).revision, revision);
    const deleted = await call('delete_wire', {...ref, wire_id: wire.id});
    const removed = await call('delete_component', {handle, revision: deleted.revision, component_id});
    assert.equal((await call('project_info', {handle})).components.length, 1);
    const restored = await call('undo', {handle, revision: removed.revision});
    await call('undo', {handle, revision: restored.revision});
    assert.deepEqual((await call('project_info', {handle})).sheets[0].wires, [wire]);
  }));

test('catalog paging, functional pins and stored part overrides', () =>
  withEditor(async call => {
    const first = await call('catalog_search', {limit: 2});
    assert.ok(first.total >= 100);
    assert.ok(first.groups.includes('Транзисторы'));
    assert.equal(first.next_offset, 2);
    const second = await call('catalog_search', {offset: first.next_offset, limit: 2});
    assert.equal(new Set([...first.items, ...second.items].map(i => i.symbol_id)).size, 4);
    await assert.rejects(call('catalog_search', {limit: 26}));
    const {handle, revision} = await call('project_new');
    const query = {handle, query: '  NPN  2.730-73  ', group: 'транзисторы',
      prefix: 'vt', pin_count: 3, status: 'draft'};
    const result = await call('catalog_search', query);
    assert.equal(result.next_offset, null);
    const bjt = result.items.find(i => i.symbol_id === 'symbol/transistor.bjt_npn');
    assert.equal(bjt.name, 'Биполярный транзистор NPN');
    assert.equal(bjt.source, 'library');
    assert.equal(bjt.pin_count, 3);
    assert.equal(bjt.status, 'draft');
    assert.match(bjt.standard_refs[0], /ГОСТ 2\.730-73/);
    assert.deepEqual(bjt.pins.map(p => [p.physical_pin_number, p.name]),
      [['1','B'], ['2','C'], ['3','E']]);
    assert.equal((await call('catalog_search', {...query, pin_count: 2})).total, 0);
    assert.equal((await call('catalog_search', {...query, status: 'approved'})).total, 0);
    assert.equal((await call('catalog_search', {query: 'емкости', pin_count: 2})).items[0].part_id,
      'capacitor.fixed');
    await call('place', {handle, revision, symbol_id: bjt.symbol_id, origin_um: [40000,40000]});
    const {document} = await call('project_export', {handle});
    const part = document.project.part_definitions.find(p => p.id === bjt.part_id);
    part.physical_pins[0].name = 'База';
    const copy = await call('project_open', {json: JSON.stringify(document)});
    const saved = await call('catalog_search', {handle: copy.handle, query: bjt.symbol_id});
    assert.equal(saved.items[0].source, 'project');
    assert.equal(saved.items[0].pins[0].name, 'База');
    assert.equal((await call('catalog_search', query)).items[0].pins[0].name, 'B');
  }));

test('rename and text edits respect revision, sheet, undo and project round trip', () =>
  withEditor(async call => {
    const {handle, document} = await makeExample(call);
    const edit = (name, revision, args) => call(name, {handle, revision, ...args});
    await edit('rename', 3, {title: 'Стенд', sheet_name: 'Питание'});
    await edit('rename', 4, {title: 'Стенд 1'});
    const note = {text: 'Вход', at_um: [20000,30000], height_um: 3500};
    const {text_id} = await edit('write_text', 5, note);
    await assert.rejects(edit('delete_text', 5, {text_id}), /STALE_REVISION/);
    await assert.rejects(edit('write_text', 6, {...note, height_um: 0}));
    await assert.rejects(edit('write_text', 6, {...note, text_id: 'missing'}), /UNKNOWN_TEXT/);
    const revised = await edit('write_text', 6, {...note, text_id, text: 'Вход 1'});
    assert.equal(revised.text_id, text_id);
    await edit('delete_text', 7, {text_id});
    assert.deepEqual((await call('project_info', {handle})).sheets[0].texts, []);
    await edit('undo', 8);
    const updated = (await call('project_export', {handle})).document;
    assert.deepEqual(updated.project.nets, document.project.nets);
    assert.deepEqual(updated.project.sheets[0].wires, document.project.sheets[0].wires);
    const copy = await call('project_open', {json: JSON.stringify(updated)});
    assert.equal(copy.title, 'Стенд 1');
    assert.equal(copy.sheets[0].name, 'Питание');
    assert.equal(copy.sheets[0].texts.length, 1);
    const [text] = copy.sheets[0].texts;
    assert.equal(text.id, text_id);
    assert.equal(text.text, 'Вход 1');
    assert.equal(text.height_um, note.height_um);
    assert.deepEqual(text.at_um, note.at_um);
    const {sheet_id} = await edit('add_sheet', 9);
    await edit('select_sheet', 10, {sheet_id});
    await assert.rejects(edit('delete_text', 11, {text_id}), /UNKNOWN_TEXT/);
    await assert.rejects(edit('rename', 11, {title: 'Ошибка', sheet_name: 'Питание'}),
      /DUPLICATE_SHEET_NAME/);
    assert.equal((await call('project_info', {handle})).title, 'Стенд 1');
  }));
