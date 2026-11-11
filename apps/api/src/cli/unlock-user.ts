import { runUnlockUser } from './recovery-cli.js';

// Uso: pnpm unlock-user -- --username <usuario> [--org <slug>] [--confirm-host]
process.exit(await runUnlockUser(process.argv.slice(2), process.env));
