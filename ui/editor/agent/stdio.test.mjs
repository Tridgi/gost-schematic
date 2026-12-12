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
    assert.equal(tools.length, 19);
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
