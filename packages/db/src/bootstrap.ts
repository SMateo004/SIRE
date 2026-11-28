import pg from 'pg';

// Roles de la aplicación en una base que no creó docker-compose (PD-18): Render, otra base
// administrada o un PostgreSQL instalado en la PC. Hace lo mismo que infra/postgres/init/10-roles.sh,
// pero con un usuario que puede no ser superusuario: alcanza con que pueda crear roles y sea dueño de
// la base. Es idempotente: se puede correr en cada despliegue.
//
// - app_owner: dueño de la base y del esquema; las migraciones corren como él. Sin contraseña es
//   NOLOGIN, y las migraciones entran con la URL del administrador y pasan a app_owner (SET ROLE).
// - app_rw: el rol de la aplicación. Su contraseña se fija en cada corrida.

export interface BootstrapOptions {
  appRwPassword: string;
  /** Con contraseña, app_owner puede entrar directo (desarrollo); sin ella, NOLOGIN. */
  appOwnerPassword?: string | undefined;
}

export interface BootstrapReport {
  admin: string;
  database: string;
  createdRoles: string[];
  appOwnerLogin: boolean;
}

const OWNER = 'app_owner';
const APP = 'app_rw';

export async function bootstrapRoles(
  adminUrl: string,
  options: BootstrapOptions,
): Promise<BootstrapReport> {
  if (!options.appRwPassword) throw new Error('Falta la contraseña de app_rw');
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const [who] = (
      await client.query<{ admin: string; database: string; superuser: boolean }>(
        `select current_user as admin, current_database() as database,
                (select rolsuper from pg_roles where rolname = current_user) as superuser`,
      )
    ).rows;
    const { admin, database, superuser } = who!;
    const db = client.escapeIdentifier(database);
    const me = client.escapeIdentifier(admin);
    const createdRoles: string[] = [];
    const exists = async (role: string) =>
      (await client.query('select 1 from pg_roles where rolname = $1', [role])).rowCount === 1;

    await client.query('begin');
    for (const role of [OWNER, APP]) {
      if (!(await exists(role))) {
        await client.query(`create role ${role}`);
        createdRoles.push(role);
      }
    }
    const ownerLogin = options.appOwnerPassword
      ? `login password ${client.escapeLiteral(options.appOwnerPassword)}`
      : 'nologin password null';
    await client.query(`alter role ${OWNER} with ${ownerLogin}`);
    await client.query(
      `alter role ${APP} with login password ${client.escapeLiteral(options.appRwPassword)}`,
    );
    // El administrador tiene que poder pasar a app_owner: para darle la base y para migrar.
    if (!superuser) await client.query(`grant ${OWNER} to ${me}`);
    await client.query(`alter database ${db} owner to ${OWNER}`);
    await client.query(`revoke all on database ${db} from public`);
    await client.query(`grant connect on database ${db} to ${APP}, ${me}`);
    await client.query(`alter schema public owner to ${OWNER}`);
    await client.query('revoke create on schema public from public');
    await client.query(`grant usage on schema public to ${APP}`);
    await client.query('commit');
    return { admin, database, createdRoles, appOwnerLogin: Boolean(options.appOwnerPassword) };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
