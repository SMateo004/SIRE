import { runCreatePlatformAdmin } from './create-platform-admin-cli.js';

// Uso: pnpm create-platform-admin -- --username <usuario> --full-name "<nombre>" [--reset] [--confirm-host]
process.exit(await runCreatePlatformAdmin(process.argv.slice(2), process.env));
