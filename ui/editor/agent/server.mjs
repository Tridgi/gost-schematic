import {randomUUID} from 'node:crypto';
import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {SkillsExtension, memorySkillFiles} from '@modelcontextprotocol/server/ext/skills';
import {z} from 'zod';
import {AuthoringSession, newBlankProject} from '../src/authoring/session.ts';
import {parseProjectJsonStrict} from '../src/authoring/strict-json.ts';
import skill from './SKILL.md';

const skills = await SkillsExtension.load(memorySkillFiles({
  'gost-schematic-editor/SKILL.md': skill
}), {strict: true});

const id = z.string().min(1).max(256);
const point = z.array(z.int().min(-1e9).max(1e9)).length(2);
const pin = z.strictObject({component_id: id, physical_pin_number: id});
const ref = {handle: z.uuid()};
const guard = {...ref, revision: z.int().nonnegative()};

function summary(handle, session) {
  return {handle, revision: session.revision, can_undo: session.canUndo, can_redo: session.canRedo};
}

function info(handle, session) {
  const {project, workspace} = session.file;
  return {
    ...summary(handle, session), active_sheet_id: workspace.active_sheet_id,
    symbols: project.symbol_definitions.map(s => ({
      symbol_id: s.id, pins: s.pins.map(p => p.physical_pin_number)
    })),
    sheets: project.sheets.map(s => ({
      sheet_id: s.id, paper: s.frame.paper, size_um: s.frame.size_um, instances: s.instances, wires: s.wires, junctions: s.junctions
    })),
    components: project.components, nets: project.nets
  };
}

function createServer() {
  const server = new McpServer({name: 'gost-schematic-editor', version: '0.1.0'});
  skills.attach(server);
  const projects = new Map();

  function tool(name, description, shape, action, readOnlyHint = false) {
    server.registerTool(name, {
      description, inputSchema: z.strictObject(shape),
      annotations: {readOnlyHint, openWorldHint: false, destructiveHint: name === 'project_close' || name.startsWith('delete_')}
    }, args => {
      try {
        const data = action(args);
        return {content: [{type: 'text', text: JSON.stringify(data)}], structuredContent: data};
      } catch (error) {
        const code = error.code ?? error.message?.split(':')[0];
        const text = /^[A-Z][A-Z0-9_]+$/.test(code) ? code : 'INVALID_PROJECT_OR_EDIT';
        return {isError: true, content: [{type: 'text', text}]};
      }
    });
  }

  function open(document) {
    if (projects.size >= 4) throw Error('CLOSE_UNUSED_PROJECT');
    const session = new AuthoringSession(document);
    const handle = randomUUID();
    const result = info(handle, session);
    projects.set(handle, {session, historyBytes: 0});
    return result;
  }

  function lookup({handle, revision}) {
    const entry = projects.get(handle);
    if (!entry) throw Error('UNKNOWN_HANDLE');
    if (revision !== undefined && revision !== entry.session.revision) throw Error('STALE_REVISION');
    return entry;
  }

  tool('project_new', 'Create an in-memory A3 draft.', {}, () => open(newBlankProject()));
  tool('project_open', 'Open synthetic ProjectV2 JSON text as a separate draft.', {
    json: z.string().max(2_000_000)
  }, a => open(parseProjectJsonStrict(a.json)));
  tool('project_info', 'List current revision, symbols, instances, sheets and nets.', ref,
    a => info(a.handle, lookup(a).session), true);
  tool('project_export', 'Return the complete ProjectV2 document for the host to save.', ref, a => {
    const {session} = lookup(a);
    return {...summary(a.handle, session), document: session.file};
  }, true);
  tool('project_close', 'Discard the draft and history. Export first.', guard, a => {
    lookup(a);
    projects.delete(a.handle);
    return {closed: true};
  });

  // Keep the revision check and edit synchronous. AuthoringSession commits
  // atomically and owns its history, including revisions after undo/redo.
  function edit(name, description, shape, apply) {
    tool(name, description, {...guard, ...shape}, a => {
      const entry = lookup(a);
      const s = entry.session;
      const bytes = Buffer.byteLength(JSON.stringify(s.file));
      if (entry.historyBytes + bytes > 16 * 1024 * 1024) throw Error('EXPORT_AND_REOPEN');
      const result = apply(s, s.newTransaction(randomUUID()), a);
      entry.historyBytes += bytes;
      return {...summary(a.handle, s), ...result};
    });
  }
  edit('place', 'Place a symbol at [x,y] in integer micrometres.', {
    symbol_id: id, origin_um: point
  }, (s, tx, a) => {
    const instance_id = s.place(tx, a.symbol_id, a.origin_um);
    const instance = s.file.project.sheets.flatMap(sh => sh.instances).find(i => i.id === instance_id);
    return {instance_id, component_id: instance.component_id};
  });
  edit('connect', 'Connect two physical pins on the active sheet. Optional bends in µm.', {
    start: pin, end: pin, bends_um: z.array(point).max(128).optional()
  }, (s, tx, a) => s.connect(tx, a.start, a.end, a.bends_um));
  edit('set_property', 'Change an instance reference designator or value.', {
    instance_id: id, key: z.enum(['refdes', 'value']), value: z.string().max(256)
  }, (s, tx, a) => s.updateProperty(tx, a.instance_id, a.key, a.value));
  edit('move', 'Move to an absolute [x,y] in µm without automatic rerouting.', {
    component_id: id, origin_um: point
  }, (s, tx, a) => s.move(tx, a.component_id, a.origin_um));
  edit('rotate', 'Rotate 90 degrees without automatic rerouting.', {component_id: id},
    (s, tx, a) => s.rotate(tx, a.component_id));
  edit('delete_wire', 'Remove a routed wire on the active sheet. Inspect net status afterwards.',
    {wire_id: id}, (s, tx, a) => s.deleteWire(tx, a.wire_id));
  edit('delete_component', 'Remove a disconnected component and its instances.',
    {component_id: id}, (s, tx, a) => s.deleteComponent(tx, a.component_id));
  const segment = {wire_id: id, segment_id: id};
  edit('move_segment', 'Offset an interior wire segment perpendicular to its axis in µm.',
    {...segment, delta_um: z.int().min(-1e9).max(1e9)},
    (s, tx, a) => s.moveSegment(tx, a.wire_id, a.segment_id, a.delta_um));
  edit('create_junction', 'Join distinct crossing wires belonging to one net.',
    {segments: z.array(z.strictObject(segment)).min(2).max(16)},
    (s, tx, a) => s.createJunction(tx, a.segments));
  edit('add_sheet', 'Add a blank A3 sheet without changing the active sheet.', {},
    (s, tx) => ({sheet_id: s.addSheet(tx)}));
  edit('select_sheet', 'Activate a sheet by ID.', {sheet_id: id},
    (s, tx, a) => s.selectSheet(tx, a.sheet_id));
  edit('set_paper', 'Change active sheet landscape size.', {paper: z.enum(['A4','A3','A2'])},
    (s, tx, a) => s.setPaper(tx, a.paper));
  for (const op of ['undo', 'redo']) {
    tool(op, op === 'undo' ? 'Undo one edit.' : 'Redo one edit.', guard, a => {
      const {session} = lookup(a);
      if (!session[op]()) throw Error('EMPTY_HISTORY');
      return summary(a.handle, session);
    });
  }
  return server;
}

serveStdio(createServer, {onerror: e => console.error(e)});
