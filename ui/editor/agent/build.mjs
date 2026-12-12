import {build} from 'esbuild';

// Resolve esbuild from the editor lockfile. Ship the shared editor logic
// and skill as source assets, leaving only the MCP SDK and Zod external.
await build({
  entryPoints: ['server.mjs'], outfile: 'dist/server.mjs',
  platform: 'node', target: 'node22', format: 'esm',
  bundle: true, packages: 'external', loader: {'.md': 'text'}
});

if(process.argv.includes('--standalone')){
  await build({
    entryPoints:['dist/server.mjs'],outfile:'dist/GOST-Agent.mjs',
    platform:'node',target:'node22',format:'esm',bundle:true,
    banner:{js:'import {createRequire as _createRequire} from "node:module";const require=_createRequire(import.meta.url);'}
  });
}
