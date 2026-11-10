import { runCreateAdmin } from './create-admin-cli.js';

// Uso: pnpm create-admin -- --username <usuario> --full-name "<nombre>" [--org "<organización>"] [--slug <slug>] [--confirm-host]
process.exit(await runCreateAdmin(process.argv.slice(2), process.env));
