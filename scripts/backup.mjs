// Respaldos de la base local con pg_dump, sin Docker (docs/respaldos.md).
//
//   pnpm backup                       copia sisrep_demo (SISREP_BACKUP_DB) en formato custom en
//                                     SISREP_BACKUP_DIR y deja las últimas SISREP_BACKUP_KEEP (14).
//   pnpm backup:restore [archivo]     restaura la copia indicada (o la más nueva) en una base nueva
//                                     sisrep_restore_…; nunca sobre una base existente.
//   pnpm backup:restore --borrar <b>  borra una base sisrep_restore_… creada por el comando anterior.
//
// La URL de administración se lee del mismo archivo que la demo (SISREP_DB_URL_FILE, o
// C:\secretos\sisrep-db-url.txt), solo de un servidor local y nunca con NODE_ENV=production. La
// contraseña pasa a pg_dump y pg_restore por el entorno (PGPASSWORD), no por la línea de comandos, y no
// se imprime. Requiere `pnpm install`; no requiere `pnpm build`.
import { BackupError, backup, restore } from './backup-core.mjs';

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'crear') await backup();
  else if (command === 'restaurar') await restore(args);
  else
    throw new BackupError(
      'Uso: node scripts/backup.mjs crear | restaurar [archivo] | restaurar --borrar <base>',
    );
} catch (error) {
  console.error(error instanceof BackupError ? error.message : error);
  process.exitCode = 1;
}
