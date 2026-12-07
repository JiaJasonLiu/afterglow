// Runs the headless test suites through esbuild bundles.
import { execSync } from 'node:child_process';
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
run('npx esbuild tests/engine.test.ts --bundle --format=esm --platform=node --outfile=tests/.engine.mjs --log-level=error');
run('node tests/.engine.mjs');
run('npx esbuild tests/auth.test.ts --bundle --format=esm --platform=node --outfile=tests/.auth.mjs --log-level=error');
run('node tests/.auth.mjs');
run('npx esbuild tests/tmdb-proxy.test.ts --bundle --format=esm --platform=node --outfile=tests/.tmdb.mjs --log-level=error');
run('node tests/.tmdb.mjs');
run('npx esbuild tests/sync.test.ts --bundle --format=esm --platform=node --external:fake-indexeddb --external:@upstash/redis --outfile=tests/.sync.mjs --log-level=error');
run('node tests/.sync.mjs');
run('npx esbuild tests/render.test.tsx --bundle --format=esm --platform=node --jsx=automatic --external:jsdom --external:fake-indexeddb --outfile=tests/.render.mjs --log-level=error');
run('node tests/.render.mjs');
run(process.platform === 'win32' ? 'del tests\\.engine.mjs tests\\.auth.mjs tests\\.tmdb.mjs tests\\.sync.mjs tests\\.render.mjs' : 'rm -f tests/.engine.mjs tests/.auth.mjs tests/.tmdb.mjs tests/.sync.mjs tests/.render.mjs');
