import { ownerConnectionString, resetDatabase } from '../migrate.js';

if (process.env['NODE_ENV'] === 'production') {
  console.error('db:reset está prohibido en producción.');
  process.exit(1);
}

await resetDatabase(ownerConnectionString());
console.log('Base reiniciada y migraciones aplicadas.');
