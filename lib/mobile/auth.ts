import { OAuth2Client } from 'google-auth-library';
import { randomToken, sessionTokenHash } from '../auth/crypto';
import { kvDel, kvGet, kvGetDel, kvSet } from '../auth/redis';
import {
  createUser,
  EmailTakenError,
  findUserByEmail,
  findUserById,
  findUserByOAuth,
  toPublicUser,
} from '../auth/users';
import { usernameFromEmail } from '../auth/validation';
const google = new OAuth2Client();
export class MobileError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function mobileToken(request: Request) {
  return (
    request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{40,100})$/)?.[1] || null
  );
}
export async function mobileUser(request: Request) {
  const token = mobileToken(request);
  if (!token) return null;
  const raw = await kvGet('mobile:session:' + sessionTokenHash(token));
  if (!raw) return null;
  let session: { userId?: string; expiresAt?: number };
  try {
    session = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!session.userId || !session.expiresAt || session.expiresAt <= Date.now()) return null;
  const user = await findUserById(session.userId);
  return user ? toPublicUser(user) : null;
}
export async function requireMobileUser(request: Request) {
  const user = await mobileUser(request);
  if (!user) throw new MobileError(401, 'Masuk untuk melanjutkan.');
  return user;
}
export async function googleChallenge() {
  const clientId = (process.env.MOBILE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID)?.trim();
  if (!clientId) throw new MobileError(503, 'Login Google belum dikonfigurasi.');
  const challengeId = randomToken(24),
    nonce = randomToken(32);
  await kvSet('mobile:oauth:' + sessionTokenHash(challengeId), nonce, 300);
  return { challengeId, nonce, clientId };
}
export async function googleLogin(input: Record<string, unknown>) {
  if (
    typeof input.challengeId !== 'string' ||
    !/^[A-Za-z0-9_-]{24,100}$/.test(input.challengeId) ||
    typeof input.idToken !== 'string' ||
    input.idToken.length > 12000
  )
    throw new MobileError(422, 'Data login tidak valid.');
  const clientId = (process.env.MOBILE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID)?.trim();
  if (!clientId) throw new MobileError(503, 'Login Google belum dikonfigurasi.');
  const nonce = await kvGetDel('mobile:oauth:' + sessionTokenHash(input.challengeId));
  if (!nonce) throw new MobileError(401, 'Permintaan login kedaluwarsa. Ulangi login.');
  let payload;
  try {
    payload = (
      await google.verifyIdToken({ idToken: input.idToken, audience: clientId })
    ).getPayload();
  } catch {
    throw new MobileError(401, 'Token Google tidak valid.');
  }
  const claims = payload as typeof payload & { nonce?: string };
  if (!claims?.sub || !claims.email || claims.email_verified !== true || claims.nonce !== nonce)
    throw new MobileError(401, 'Verifikasi akun Google gagal.');
  let user = await findUserByOAuth('google', claims.sub);
  if (!user) {
    const email = claims.email.toLowerCase();
    if (await findUserByEmail(email))
      throw new MobileError(409, 'Email sudah memakai metode login lain.');
    try {
      user = await createUser({
        email,
        username: usernameFromEmail(email),
        provider: 'google',
        providerId: claims.sub,
        avatar: claims.picture,
      });
    } catch (error) {
      if (!(error instanceof EmailTakenError)) throw error;
      user = await findUserByOAuth('google', claims.sub);
      if (!user) throw new MobileError(409, 'Email sudah terdaftar dengan metode lain.');
    }
  }
  const token = randomToken(32),
    expiresAt = Date.now() + 2592000000;
  await kvSet(
    'mobile:session:' + sessionTokenHash(token),
    JSON.stringify({ userId: user.id, expiresAt }),
    2592000,
  );
  return { token, expiresAt, user: toPublicUser(user) };
}
export async function mobileLogout(request: Request) {
  const token = mobileToken(request);
  if (token) await kvDel('mobile:session:' + sessionTokenHash(token));
}
