import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { TOKEN_SCOPES, type TokenScope } from '@sisrep/shared';
import { jwtVerify, SignJWT } from 'jose';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
} from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../../infra/config/index.js';
import { LOGGER } from '../../../infra/logging/index.js';

// ADR-005 §2: access token JWT de 10 minutos, ES256 con kid. Nada más que ES256 se acepta.
export const ACCESS_TOKEN_TTL_SECONDS = 600;
export const TOKEN_ISSUER = 'sisrep';
export const TOKEN_AUDIENCE = 'sisrep-api';
const ALGORITHM = 'ES256';

export interface AccessClaims {
  sub: string;
  org: string;
  sid: string;
  branch: string | null;
  pv: number;
  scope: TokenScope;
}

const claimsSchema = z.object({
  sub: z.uuid(),
  org: z.uuid(),
  sid: z.uuid(),
  branch: z.uuid().nullable(),
  pv: z.number().int(),
  scope: z.enum(TOKEN_SCOPES),
});

@Injectable()
export class TokenService implements OnModuleInit {
  private signingKid = '';
  private signingKey!: KeyObject;
  private readonly verificationKeys = new Map<string, KeyObject>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const { signingKey, previousKey } = this.config.auth;
    if (signingKey) {
      this.signingKid = signingKey.kid;
      this.signingKey = createPrivateKey(signingKey.privateKeyPem);
    } else {
      // loadConfig ya lo valida; esto es una segunda barrera por si la configuración se arma a mano.
      if (!this.config.auth.allowEphemeralKey) {
        throw new Error('Falta la llave de firma JWT: la efímera es solo para development o test');
      }
      this.signingKid = `ephemeral-${randomBytes(4).toString('hex')}`;
      this.signingKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
      this.logger.warn(
        { kid: this.signingKid },
        'Sin JWT_PRIVATE_KEY: llave efímera de desarrollo; los tokens no sobreviven a un reinicio',
      );
    }
    this.verificationKeys.set(this.signingKid, createPublicKey(this.signingKey));
    if (previousKey) {
      this.verificationKeys.set(previousKey.kid, createPublicKey(previousKey.publicKeyPem));
    }
  }

  sign(claims: AccessClaims): Promise<string> {
    return new SignJWT({
      org: claims.org,
      sid: claims.sid,
      branch: claims.branch,
      pv: claims.pv,
      scope: claims.scope,
    })
      .setProtectedHeader({ alg: ALGORITHM, kid: this.signingKid, typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(TOKEN_ISSUER)
      .setAudience(TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  // null ante cualquier problema (firma, algoritmo, kid, vencimiento, emisor, claims): el guard
  // responde 401 sin dar el motivo.
  async verify(token: string): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(
        token,
        (header) => {
          const key = header.kid ? this.verificationKeys.get(header.kid) : undefined;
          if (!key) throw new Error('kid desconocido');
          return key;
        },
        {
          algorithms: [ALGORITHM],
          issuer: TOKEN_ISSUER,
          audience: TOKEN_AUDIENCE,
          requiredClaims: ['exp', 'iat', 'sub'],
        },
      );
      const claims = claimsSchema.safeParse(payload);
      return claims.success ? claims.data : null;
    } catch {
      return null;
    }
  }
}
