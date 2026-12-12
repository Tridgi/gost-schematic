import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';

export async function withEditor(run, mode = {pin: '2026-07-28'}) {
  const client = new Client({name: 'gscad-smoke', version: '0.1.0'}, {versionNegotiation: {mode}});
  const transport = new StdioClientTransport({
    command: process.execPath, args: [process.env.GSCAD_TEST_SERVER || fileURLToPath(new URL('./dist/server.mjs', import.meta.url))]
  });
  async function call(name, args = {}) {
    const response = await client.callTool({name, arguments: args});
    if (response.isError) throw Error(response.content[0].text);
    return response.structuredContent;
  }
  try {
    await client.connect(transport);
    return await run(call, client);
  } finally {
    await client.close();
  }
}

export async function makeExample(call) {
  const {handle, revision} = await call('project_new');
  const r = await call('place', {handle, revision, symbol_id: 'symbol/resistor.fixed', origin_um: [90000,90000]});
  const c = await call('place', {handle, revision: r.revision, symbol_id: 'symbol/capacitor.fixed', origin_um: [250000,90000]});
  await call('connect', {handle, revision: c.revision,
    start: {component_id: r.component_id, physical_pin_number: '2'},
    end: {component_id: c.component_id, physical_pin_number: '1'}
  });
  return call('project_export', {handle});
}
