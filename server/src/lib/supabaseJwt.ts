import { createHmac, timingSafeEqual } from 'node:crypto';
import { verify } from 'hono/jwt';

const DEFAULT_CLOCK_TOLERANCE_SECONDS = 60;

function base64UrlToBuffer(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Verifies a Supabase HS256/HS384/HS512 JWT with small clock-skew tolerance on `iat`/`nbf`/`exp`.
 * Hono's built-in `verify()` rejects tokens when the VPS clock trails Supabase Auth by even 1 second
 * (`JwtTokenIssuedAt: Invalid "iat" claim`).
 */
export async function verifySupabaseJwt<T = Record<string, any>>(
  token: string,
  secret: string,
  clockToleranceSeconds = DEFAULT_CLOCK_TOLERANCE_SECONDS
): Promise<T> {
  try {
    return (await verify(token, secret)) as unknown as T;
  } catch (err: any) {
    if (err?.name !== 'JwtTokenIssuedAt' && err?.name !== 'JwtTokenNotBefore') {
      throw err;
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      throw err;
    }
    const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
    const header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8'));
    const algMap: Record<string, string> = {
      HS256: 'sha256',
      HS384: 'sha384',
      HS512: 'sha512',
    };
    const digestAlg = algMap[String(header?.alg || 'HS256')];
    if (!digestAlg) {
      throw err;
    }

    const expectedSig = createHmac(digestAlg, secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const providedSig = base64UrlToBuffer(sigB64);

    if (
      expectedSig.length !== providedSig.length ||
      !timingSafeEqual(expectedSig, providedSig)
    ) {
      throw err;
    }

    const payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8'));
    const now = Math.floor(Date.now() / 1000);

    if (typeof payload.exp === 'number' && payload.exp <= now - clockToleranceSeconds) {
      throw err;
    }
    if (typeof payload.nbf === 'number' && payload.nbf > now + clockToleranceSeconds) {
      throw err;
    }
    if (typeof payload.iat === 'number' && payload.iat > now + clockToleranceSeconds) {
      throw err;
    }

    return payload as T;
  }
}
