import { runMigrateCli } from '../migrate-cli.js';

process.exitCode = await runMigrateCli(process.argv.slice(2), process.env);
