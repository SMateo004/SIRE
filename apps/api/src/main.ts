import 'reflect-metadata';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './infra/config/index.js';

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const app = await createApp(config);
await app.listen({ port: config.port, host: config.host });
