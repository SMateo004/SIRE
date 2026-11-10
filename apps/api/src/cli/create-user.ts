import { runCreateUser } from './create-user-cli.js';

process.exit(await runCreateUser(process.argv.slice(2), process.env));
