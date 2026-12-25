import { cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/* Puts the built widget into a website:  npm run copy-widget -- ../aung-htet-linn-portfolio ../astrid */

for (const site of process.argv.slice(2)) {
  if (!existsSync(join(site, 'public'))) throw new Error(`${site} has no public folder`);
  const target = join(site, 'public', 'assistant');
  // the call file's name changes with its content, so old copies would pile up
  await rm(target, { recursive: true, force: true });
  await cp('dist/widget', target, { recursive: true });
  console.log(`copied to ${target}`);
}
