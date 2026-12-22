import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {withEditor} from './client.mjs';

// Synthesizes R1 + C1 over the real Node stdio MCP server, writes the host
// artifact as UTF-8 .gscad.json, imports it back and compares the electrical
// graph by refdes/pin number rather than by generated ids.
function pinsByRefdes(document) {
  const refdes = new Map(document.project.components.map(c => [c.id, c.refdes]));
  return document.project.nets.map(net => ({
    name: net.name,
    route_status: net.route_status,
    members: net.members.map(m => `${refdes.get(m.component_id)}.${m.physical_pin_number}`).sort(),
  }));
}

test('chain: R1.2-C1.1 survives export to UTF-8 .gscad.json and re-import, undo/redo restores the net', () =>
  withEditor(async call => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gscad-chain-'));
    try {
      const {handle, revision} = await call('project_new');
      assert.equal(revision, 0);
      const r = await call('place', {handle, revision, symbol_id: 'symbol/resistor.fixed', origin_um: [90000, 90000]});
      const c = await call('place', {handle, revision: r.revision, symbol_id: 'symbol/capacitor.fixed', origin_um: [250000, 90000]});
      const renamed = await call('rename', {handle, revision: c.revision, title: 'Проверка цепи'});
      const connected = await call('connect', {
        handle, revision: renamed.revision,
        start: {component_id: r.component_id, physical_pin_number: '2'},
        end: {component_id: c.component_id, physical_pin_number: '1'},
      });
      assert.equal(connected.revision, 4);
      const exported = await call('project_export', {handle});
      assert.equal(exported.document.project.title, 'Проверка цепи');
      assert.deepEqual(exported.document.project.components.map(item => item.refdes), ['R1', 'C1']);
      assert.deepEqual(pinsByRefdes(exported.document), [{name: 'N1', route_status: 'verified', members: ['C1.1', 'R1.2']}]);
      const wire = exported.document.project.sheets[0].wires[0];
      assert.deepEqual(wire.vertices.map(v => v.anchor.physical_pin_number), ['2', '1']);
      assert.equal(wire.vertices[0].anchor.component_id, r.component_id);
      assert.equal(wire.vertices[1].anchor.component_id, c.component_id);

      const file = path.join(dir, 'Проверка цепи.gscad.json');
      writeFileSync(file, JSON.stringify(exported.document, null, 2), 'utf8');
      const raw = readFileSync(file, 'utf8');
      assert.match(raw, /"format": "gscad-project"/);
      assert.match(raw, /"format_version": 2/);
      assert.match(raw, /Проверка цепи/);

      const reopened = await call('project_open', {json: raw});
      assert.notEqual(reopened.handle, handle);
      assert.equal(reopened.revision, 0);
      const reread = await call('project_export', {handle: reopened.handle});
      assert.deepEqual(reread.document, exported.document);
      assert.deepEqual(pinsByRefdes(reread.document), [{name: 'N1', route_status: 'verified', members: ['C1.1', 'R1.2']}]);
      assert.equal(reread.document.project.sheets[0].wires[0].vertices[0].anchor.physical_pin_number, '2');
      assert.equal(reread.document.project.sheets[0].wires[0].vertices[1].anchor.physical_pin_number, '1');

      const undone = await call('undo', {handle, revision: connected.revision});
      assert.equal(undone.revision, 5);
      const afterUndo = await call('project_export', {handle});
      assert.equal(afterUndo.document.project.sheets[0].wires.length, 0);
      assert.equal(afterUndo.document.project.title, 'Проверка цепи');
      assert.deepEqual(pinsByRefdes(afterUndo.document).flatMap(net => net.members), []);

      const redone = await call('redo', {handle, revision: undone.revision});
      assert.equal(redone.revision, 6);
      const afterRedo = await call('project_export', {handle});
      assert.deepEqual(afterRedo.document.project.sheets[0].wires, exported.document.project.sheets[0].wires);
      assert.deepEqual(pinsByRefdes(afterRedo.document), [{name: 'N1', route_status: 'verified', members: ['C1.1', 'R1.2']}]);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  }));

test('chain: parallel reads on one handle and a same-revision edit conflict keeps the winner', () =>
  withEditor(async call => {
    const {handle} = await call('project_new');
    const placed = await call('place', {
      handle, revision: 0, symbol_id: 'symbol/resistor.fixed', origin_um: [90000, 90000],
    });
    const revision = placed.revision;
    const reads = await Promise.all([
      call('project_info', {handle}),
      call('project_export', {handle}),
      call('project_info', {handle}),
    ]);
    assert.equal(reads[0].revision, revision);
    assert.equal(reads[1].document.project.components.length, 1);
    assert.equal(reads[2].revision, revision);

    const [first, second] = await Promise.allSettled([
      call('move', {handle, revision, component_id: placed.component_id, origin_um: [100000, 90000]}),
      call('move', {handle, revision, component_id: placed.component_id, origin_um: [150000, 120000]}),
    ]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    assert.match(String(second.reason?.message ?? second.reason), /STALE_REVISION/);
    const exported = await call('project_export', {handle});
    assert.equal(exported.revision, first.value.revision);
    assert.deepEqual(exported.document.project.sheets[0].instances[0].origin_um, [100000, 90000]);
  }));

test('chain: two independent stdio processes are isolated sessions', async () => {
  await withEditor(async callA => {
    const projectA = await callA('project_new');
    const placedA = await callA('place', {
      handle: projectA.handle, revision: 0, symbol_id: 'symbol/resistor.fixed', origin_um: [90000, 90000],
    });
    assert.equal(placedA.revision, 1);

    await withEditor(async callB => {
      const projectB = await callB('project_new');
      assert.notEqual(projectB.handle, projectA.handle);
      await assert.rejects(callB('project_info', {handle: projectA.handle}), /UNKNOWN_HANDLE/);
      const placedB = await callB('place', {
        handle: projectB.handle, revision: 0, symbol_id: 'symbol/capacitor.fixed', origin_um: [250000, 90000],
      });
      assert.equal(placedB.revision, 1);
      const exportedB = await callB('project_export', {handle: projectB.handle});
      assert.deepEqual(exportedB.document.project.components.map(item => item.refdes), ['C1']);
      await callB('project_close', {handle: projectB.handle, revision: placedB.revision});
    });

    const stillA = await callA('project_info', {handle: projectA.handle});
    assert.equal(stillA.revision, 1);
    assert.equal(stillA.components.length, 1);
    assert.equal(stillA.components[0].refdes, 'R1');
    await assert.rejects(callA('project_close', {handle: projectA.handle, revision: 0}), /STALE_REVISION/);
  });
});
