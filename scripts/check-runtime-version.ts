import { readFileSync } from 'node:fs';
import { assertBunVersion, pinnedBunVersion } from './lib/runtime-version';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as unknown;
const expected = pinnedBunVersion(packageJson);

assertBunVersion(Bun.version, expected, process.env.CIVICSIGNAL_ALLOW_UNPINNED_BUN === '1');
process.stdout.write(`Bun ${Bun.version} runtime check passed.\n`);
