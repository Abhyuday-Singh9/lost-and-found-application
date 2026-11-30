// Runs the whole suite against a dedicated test database (<DB_NAME>_test by default).
//   1. create it once:  CREATE DATABASE lostfound_test ...; GRANT ALL ON lostfound_test.* TO 'lostfound_user'@'localhost';
//   2. npm test  (migrates the test DB, then runs every test file one at a time)
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const env = {
  ...process.env,
  NODE_ENV: 'test',
  RATE_LIMIT_ENABLED: 'false',
  UPLOAD_DIR: path.join(os.tmpdir(), `lf-test-uploads-${process.pid}`),
};
const run = (args) => spawnSync(process.execPath, args, { stdio: 'inherit', env, cwd: path.join(__dirname, '..') });

let r = run(['src/db/migrate.js']);
if (r.status !== 0) process.exit(r.status || 1);
const fs = require('node:fs');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (e.name.endsWith('.test.js')) files.push(path.relative(path.join(__dirname, '..'), f));
  }
})(__dirname);
r = run(['--test', '--test-concurrency=1', ...files]);
process.exit(r.status || 0);
