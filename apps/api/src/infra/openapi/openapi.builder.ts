import { Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { z } from 'zod';
import { errorResponseSchema, readSensitiveFields } from '../http/index.js';
import { API_DOC, type ApiDocOptions } from './api-doc.decorator.js';
import { routePath } from './routes.js';

type JsonSchema = Record<string, unknown>;

function toJsonSchema(schema: z.ZodType): JsonSchema {
  // $schema sobra dentro de un documento OpenAPI.
  const json: JsonSchema = { ...z.toJSONSchema(schema, { io: 'output' }) };
  delete json['$schema'];
  return json;
}

function joinPath(...parts: string[]): string {
  const joined = parts
    .flatMap((p) => p.split('/'))
    .filter(Boolean)
    .map((segment) => (segment.startsWith(':') ? `{${segment.slice(1)}}` : segment))
    .join('/');
  return `/${joined}`;
}

@Injectable()
export class OpenApiBuilder {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  build(): JsonSchema {
    const paths: Record<string, Record<string, unknown>> = {};

    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as object | undefined;
      if (!instance || !wrapper.metatype) continue;
      const controllerPath = String(Reflect.getMetadata(PATH_METADATA, wrapper.metatype) ?? '');
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;

      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const doc = this.reflector.get<ApiDocOptions | undefined>(API_DOC, handler);
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (!doc || method === undefined) continue;

        const handlerPath = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
        const path = joinPath(routePath(joinPath(controllerPath, handlerPath)));
        const responses: Record<string, unknown> = {
          default: {
            description: 'Error',
            content: { 'application/json': { schema: toJsonSchema(errorResponseSchema) } },
          },
        };
        for (const [status, response] of Object.entries(doc.responses)) {
          responses[status] = {
            description: response.description,
            ...(response.schema && {
              content: { 'application/json': { schema: toJsonSchema(response.schema) } },
            }),
          };
        }

        const sensitive = readSensitiveFields(handler).flatMap((rule) => rule.fields);
        (paths[path] ??= {})[RequestMethod[method].toLowerCase()] = {
          summary: doc.summary,
          ...(sensitive.length > 0 && { 'x-sensitive-fields': sensitive }),
          ...(doc.tags && { tags: doc.tags }),
          ...(doc.body && {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: toJsonSchema(doc.body) } },
            },
          }),
          responses,
        };
      }
    }

    return {
      openapi: '3.1.0',
      info: { title: 'SIS REP API', version: '0.0.0' },
      paths,
    };
  }
}
