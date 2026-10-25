import { ownerConnectionString, runMigrations } from '../migrate.js';

await runMigrations(ownerConnectionString());
console.log('Migraciones aplicadas.');
