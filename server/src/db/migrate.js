const path = require('node:path');
const { db, assertMysql8 } = require('./knex');

const directory = path.join(__dirname, 'migrations');

async function main() {
  const action = process.argv[2] || 'latest';
  const info = await assertMysql8();
  console.log(`Connected to MySQL ${info.mysqlVersion}`);

  if (action === 'rollback') {
    const [batch, files] = await db.migrate.rollback({ directory }, true); // true = all batches
    console.log(`Rolled back batch ${batch}: ${files.length} migration(s).`);
  } else {
    const [batch, files] = await db.migrate.latest({ directory });
    console.log(files.length ? `Batch ${batch}: ran ${files.length} migration(s).` : 'Already up to date.');
  }
}

main()
  .then(() => db.destroy())
  .catch(async (err) => {
    console.error('Migration failed:', err.message);
    await db.destroy().catch(() => {});
    process.exit(1);
  });
