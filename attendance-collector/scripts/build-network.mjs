import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(resolve(root,'../app/package.json'));
await require('esbuild').build({entryPoints:[resolve(root,'src/network-vendor.ts')],outfile:resolve(root,'src/network-vendor.mjs'),bundle:true,platform:'node',format:'esm',target:'node24',legalComments:'none'});
