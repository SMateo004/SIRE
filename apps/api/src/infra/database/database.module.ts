import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database, type DatabaseConnection } from '@sisrep/db';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/index.js';
import { LOGGER } from '../logging/index.js';

export const DATABASE = Symbol('DATABASE');
const DATABASE_CONNECTION = Symbol('DATABASE_CONNECTION');

// El chequeo de salud responde en 2 s con su propio temporizador. Las consultas de trabajo esperan
// más por una conexión nueva: en una PC con disco lento, un checkpoint de PostgreSQL puede demorar
// varios segundos la apertura, y con el plazo de 2 s el importador fallaba con 500 (demo del piloto).
export const HEALTH_TIMEOUT_MS = 2_000;
export const POOL_CONNECT_TIMEOUT_MS = 15_000;

/** El pool de la API. */
export function openApiDatabase(url: string): DatabaseConnection {
  return createDatabase(url, { connectionTimeoutMillis: POOL_CONNECT_TIMEOUT_MS });
}

@Injectable()
export class DatabaseHealth implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_CONNECTION) private readonly connection: DatabaseConnection) {}

  // Nunca lanza: el detalle del fallo no sale de aquí (solo "down").
  async isUp(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), HEALTH_TIMEOUT_MS);
    });
    const query = this.connection.pool.query('select 1').then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.connection.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CONNECTION,
      useFactory: (config: AppConfig, logger: Logger) => {
        const connection = openApiDatabase(config.databaseUrl);
        // Un error en una conexión inactiva (ej. la base se reinició) no debe tumbar el proceso.
        connection.pool.on('error', (err) => logger.warn({ err }, 'Error en conexión inactiva'));
        return connection;
      },
      inject: [APP_CONFIG, LOGGER],
    },
    {
      provide: DATABASE,
      useFactory: (connection: DatabaseConnection): Database => connection.db,
      inject: [DATABASE_CONNECTION],
    },
    DatabaseHealth,
  ],
  exports: [DATABASE, DatabaseHealth],
})
export class DatabaseModule {}
