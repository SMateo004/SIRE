import { runResetMfa } from './recovery-cli.js';

// Uso: pnpm reset-mfa -- --username <usuario> [--org <slug>] [--confirm-host]
process.exit(await runResetMfa(process.argv.slice(2), process.env));
