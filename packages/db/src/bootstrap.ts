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
      await client.query<{
        admin: string;
        database: string;
        superuser: boolean;
        createdb: boolean;
      }>(
        `select current_user as admin, current_database() as database,
                r.rolsuper as superuser, r.rolcreatedb as createdb
           from pg_roles r where r.rolname = current_user`,
      )
    ).rows;
    const { admin, database, superuser, createdb } = who!;
    const db = client.escapeIdentifier(database);
    const me = client.escapeIdentifier(admin);
    const createdRoles: string[] = [];
    const exists = async (role: string) =>
      (await client.query('select 1 from pg_roles where rolname = $1', [role])).rowCount === 1;

    await client.query('begin');
    const ownerLogin = options.appOwnerPassword
      ? `login password ${client.escapeLiteral(options.appOwnerPassword)}`
      : 'nologin password null';
    const appLogin = `login password ${client.escapeLiteral(options.appRwPassword)}`;
    // Un rol nuevo nace con sus atributos; solo uno que ya existía se modifica con ALTER ROLE.
    for (const [role, attributes] of [
      [OWNER, ownerLogin],
      [APP, appLogin],
    ] as const) {
      if (await exists(role)) {
        await client.query(`alter role ${role} with ${attributes}`);
      } else {
        await client.query(`create role ${role} with ${attributes}`);
        createdRoles.push(role);
      }
    }
    // El administrador tiene que poder pasar a app_owner: para darle la base y para migrar.
    if (!superuser) await client.query(`grant ${OWNER} to ${me}`);
    // Cambiar el dueño de la base exige superusuario o CREATEDB. Una base administrada puede no
    // darlo (PostgreSQL: «permission denied to change owner of database»): entonces la base sigue
    // del administrador y app_owner recibe CREATE en ella (extensiones) y es dueño del esquema.
    if (superuser || createdb) await client.query(`alter database ${db} owner to ${OWNER}`);
    else await client.query(`grant create on database ${db} to ${OWNER}`);
    await client.query(`revoke all on database ${db} from public`);
    await client.query(`grant connect on database ${db} to ${APP}, ${OWNER}, ${me}`);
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
