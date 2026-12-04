import jwt, { SignOptions } from 'jsonwebtoken';

type ExpiresIn = SignOptions['expiresIn'];

export interface JwtPayload {
  userId: string;
  companyId: string;
  role: string;
  /** Id sesi login (UserSession) — hanya ada di refresh token. */
  sid?: string;
}

export function signAccessToken(payload: JwtPayload): string {
  return jwt.sign(payload, process.env.JWT_SECRET!, {
    expiresIn: (process.env.JWT_EXPIRES_IN || '15m') as ExpiresIn,
  });
}

/**
 * Refresh token diperpanjang setiap kali dipakai (sliding), jadi user baru
 * logout kalau tidak membuka aplikasi sama sekali selama masa berlaku ini.
 */
export function signRefreshToken(payload: JwtPayload, sid?: string): string {
  const { userId, companyId, role } = payload;
  return jwt.sign(sid ? { userId, companyId, role, sid } : { userId, companyId, role }, process.env.JWT_REFRESH_SECRET!, {
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN || '365d') as ExpiresIn,
  });
}

export function verifyAccessToken(token: string): JwtPayload {
  return jwt.verify(token, process.env.JWT_SECRET!) as JwtPayload;
}

export function verifyRefreshToken(token: string): JwtPayload {
  return jwt.verify(token, process.env.JWT_REFRESH_SECRET!) as JwtPayload;
}
