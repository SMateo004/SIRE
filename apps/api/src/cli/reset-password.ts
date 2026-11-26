import { runResetPassword } from './recovery-cli.js';

// Uso: pnpm reset-password -- --username <usuario> [--org <slug>] [--confirm-host]
process.exit(await runResetPassword(process.argv.slice(2), process.env));
