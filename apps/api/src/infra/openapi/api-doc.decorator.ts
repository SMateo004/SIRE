import { SetMetadata } from '@nestjs/common';
import type { z } from 'zod';

export const API_DOC = Symbol('API_DOC');

export interface ApiDocResponse {
  description: string;
  schema?: z.ZodType;
}

// Contrato de un endpoint. El documento OpenAPI se genera desde estos esquemas zod, los mismos
// que validan la entrada: no hay un contrato escrito dos veces (ADR-002).
export interface ApiDocOptions {
  summary: string;
  tags?: string[];
  body?: z.ZodType;
  query?: z.ZodType;
  responses: Record<number, ApiDocResponse>;
}

export const ApiDoc = (options: ApiDocOptions) => SetMetadata(API_DOC, options);
