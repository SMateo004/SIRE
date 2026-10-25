import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';

// Configuración validada, logs con redacción y prefijo /api/v1 llegan en 0A.4.
const port = Number(process.env['PORT'] ?? 3000);

const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
app.enableShutdownHooks();
await app.listen({ port, host: '0.0.0.0' });
