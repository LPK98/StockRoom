// Copies the Prisma query-engine binary next to the compiled client in dist/.
// `tsc` only emits .js files, but the generated client loads the native engine
// from its own directory at runtime.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const from = join('src', 'generated', 'prisma');
const to = join('dist', 'generated', 'prisma');

if (!existsSync(from)) {
  console.error(`[build] ${from} not found – run "npm run prisma:generate" first.`);
  process.exit(1);
}

mkdirSync(to, { recursive: true });
const engines = readdirSync(from).filter((file) => file.endsWith('.node'));
for (const file of engines) {
  cpSync(join(from, file), join(to, file));
}
console.log(`[build] copied ${engines.length} Prisma engine file(s) to ${to}`);
