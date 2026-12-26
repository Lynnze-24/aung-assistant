import { cp, readdir, rm, stat } from 'node:fs/promises';
import { build } from 'esbuild';

/* Bundles the three Lambda functions and the website widget into dist/. */

await rm('dist', { recursive: true, force: true });

const lambda = (name, entry) =>
  build({
    entryPoints: { index: entry },
    outdir: `dist/${name}`,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    minify: true,
    legalComments: 'none',
    // some AWS libraries still call require()
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });

/** The calling library also ships a chat client, which pulls in server code. Calls never use it. */
const withoutChimeChat = {
  name: 'without-chime-chat',
  setup(b) {
    b.onResolve({ filter: /^@aws-sdk\/client-chime-sdk-messaging$/ }, () => ({ path: 'none', namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'module.exports = {}' }));
  },
};

await Promise.all([
  lambda('agent', 'lambda/src/fulfil.ts').then(() => cp('lambda/src/knowledge', 'dist/agent/knowledge', { recursive: true })),
  lambda('api', 'lambda/src/api.ts'),
  lambda('stop', 'lambda/src/stop.ts'),
  build({
    entryPoints: { assistant: 'widget/src/assistant.ts' },
    outdir: 'dist/widget',
    chunkNames: '[name]-[hash]',
    bundle: true,
    // the calling library is large, so it is a separate file that loads when a call starts
    splitting: true,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    minify: true,
    legalComments: 'none',
    define: { global: 'globalThis' },
    plugins: [withoutChimeChat],
  }),
]);

for (const folder of ['agent', 'api', 'stop', 'widget']) {
  for (const file of await readdir(`dist/${folder}`)) {
    console.log(`dist/${folder}/${file}  ${Math.ceil((await stat(`dist/${folder}/${file}`)).size / 1024)} KB`);
  }
}
