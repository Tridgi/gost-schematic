import {randomUUID} from 'node:crypto';
import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import {SkillsExtension, memorySkillFiles} from '@modelcontextprotocol/server/ext/skills';
import {z} from 'zod';
import {AuthoringSession, newBlankProject} from '../src/authoring/session.ts';
import {availableSymbols, bySymbol, library} from '../src/authoring/library/index.ts';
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
    ...summary(handle, session), title: project.title, active_sheet_id: workspace.active_sheet_id,
    symbols: project.symbol_definitions.map(s => ({
      symbol_id: s.id, pins: s.pins.map(p => p.physical_pin_number)
    })),
    sheets: project.sheets.map(s => ({
      sheet_id: s.id, name: s.name, paper: s.frame.paper, size_um: s.frame.size_um,
      instances: s.instances, wires: s.wires, junctions: s.junctions, texts: s.texts
    })),
    components: project.components, nets: project.nets
  };
}

function normalize(text) {
  return text.toLowerCase().replaceAll('ё', 'е').trim();
}

// Only return the geometry of each pin, never the entire drawing. An imported
// definition may have different terminal roles from a built-in with the same ID.
function searchCatalog(args, project) {
  const {offset = 0, limit = 10} = args;
  const words = normalize(args.query ?? '').split(/\s+/);
  const storedParts = new Map(project?.part_definitions.map(p => [p.id, p]));
  const symbols = project ? availableSymbols(project) : library.map(item => item.symbol);
  const groups = new Set();
  const items = [];
  let total = 0;
  for (const symbol of symbols) {
    const candidate = bySymbol.get(symbol.id);
    const builtin = candidate?.part.id === symbol.part_id ? candidate : undefined;
    const stored = storedParts.get(symbol.part_id);
    const part = stored ?? builtin?.part;
    if (!part || symbol.status === 'deprecated') continue;
    const name = builtin?.name ?? symbol.part_id;
    const group = builtin?.group ?? 'Проект';
    groups.add(group);
    if (args.group && normalize(group) !== normalize(args.group)) continue;
    if (args.prefix && normalize(part.reference_prefix) !== normalize(args.prefix)) continue;
    if (args.pin_count && args.pin_count !== symbol.pins.length) continue;
    if (args.status && args.status !== symbol.status) continue;
    const refs = Array.isArray(symbol.standard_refs) ? symbol.standard_refs : [];
    const searchable = normalize([name, group, symbol.id, symbol.part_id, builtin?.keywords,
      part.reference_prefix, ...refs, ...part.physical_pins.map(p => p.name)].join(' '));
    if (!words.every(word => searchable.includes(word))) continue;
    if (total++ < offset || items.length === limit) continue;
    const pins = new Map(part.physical_pins.map(p => [p.number, p]));
    items.push({
      symbol_id: symbol.id, part_id: part.id, name, group, prefix: part.reference_prefix,
      source: stored ? 'project' : 'library', status: symbol.status, standard_refs: refs,
      pin_count: symbol.pins.length,
      pins: symbol.pins.map(({physical_pin_number, at_um, side}) => {
        const physical = pins.get(physical_pin_number);
        return {physical_pin_number, name: physical.name, electrical_type: physical.electrical_type,
          at_um, side};
      })
    });
  }
  const next = offset + items.length;
  return {groups: [...groups], total, offset, next_offset: next < total ? next : null, items};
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
  tool('project_info', 'List revision, title, stored definitions, instances, sheets, texts and nets.', ref,
    a => info(a.handle, lookup(a).session), true);
  tool('catalog_search', 'Find placeable symbols, functional pins and standard references. ' +
    'Pass handle for project overrides. Search by keywords, exact group or prefix, pin count or status. ' +
    'Pin numbers are logical, not package pinouts. Use next_offset for more.', {
    handle: ref.handle.optional(), query: z.string().max(256).optional(),
    group: id.optional(), prefix: id.optional(), pin_count: z.int().positive().optional(),
    status: z.enum(['draft', 'approved']).optional(), offset: z.int().nonnegative().optional(),
    limit: z.int().min(1).max(25).optional()
  }, a => searchCatalog(a, a.handle ? lookup(a).session.file.project : undefined), true);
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
  edit('rename', 'Rename the project and optionally its active sheet.', {
    title: id, sheet_name: id.optional()
  }, (s, tx, a) => {
    const {project, workspace} = s.file;
    const sheet = project.sheets.find(sh => sh.id === workspace.active_sheet_id);
    s.rename(tx, a.title, a.sheet_name ?? sheet.name);
  });
  edit('write_text', 'Add a sheet annotation, or update an existing text_id. ' +
    'Coordinates and height are in integer µm. Text does not connect nets.', {
    text: id, at_um: point, height_um: z.int().min(1).max(100000), text_id: id.optional()
  }, (s, tx, a) => ({text_id: s.writeText(tx, a.text, a.at_um, a.height_um, a.text_id)}));
  edit('delete_text', 'Remove an annotation on the active sheet by its text_id.',
    {text_id: id}, (s, tx, a) => s.deleteText(tx, a.text_id));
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
