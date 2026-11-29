import type { Request, Response } from 'express';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { JwtPayload } from './jwt.js';

const base = env.APP_CONTENT_ORIGIN ? new URL(env.APP_CONTENT_ORIGIN) : null;
const appIdPattern = /^[a-f0-9]{24}$/;
const secret = createHmac('sha256', env.JWT_SECRET).update('dashy-content-session').digest();
export const contentCookie = base?.protocol === 'https:' ? '__Host-dashy_content' : 'dashy_content';
export const contentSessionSeconds = 15 * 60;

export function contentOrigin(id: string): string | null {
  if (!base || !appIdPattern.test(id)) return null;
  return `${base.protocol}//${id}.${base.host}`;
}

/** undefined for the portal, null for a reserved but invalid content host. */
export function contentHost(req: Request): string | null | undefined {
  if (!base) return undefined;
  const hostname = (req.get('host') ?? '').toLowerCase().split(':')[0].replace(/\.$/, '');
  if (hostname === base.hostname) return null;
  const suffix = `.${base.hostname}`;
  if (!hostname.endsWith(suffix)) return undefined;
  const id = hostname.slice(0, -suffix.length);
  return appIdPattern.test(id) ? id : null;
}

type Capability = { kind: 'open' | 'session' | 'preview' | 'preview-session'; user: JwtPayload };

export function signContentAccess(id: string, kind: Capability['kind'], user: JwtPayload): string {
  return jwt.sign({ kind, user }, secret, {
    algorithm: 'HS256',
    audience: id,
    expiresIn: kind.endsWith('session') ? contentSessionSeconds : 30,
  });
}

export function readContentAccess(id: string, token: unknown, kind: Capability['kind']): JwtPayload | null {
  if (typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'], audience: id }) as Capability;
    return payload.kind === kind ? payload.user : null;
  } catch {
    return null;
  }
}

export function setContentCookie(res: Response, id: string, user: JwtPayload, preview: boolean): void {
  res.cookie(contentCookie, signContentAccess(id, preview ? 'preview-session' : 'session', user), {
    httpOnly: true,
    secure: base?.protocol === 'https:',
    sameSite: 'lax',
    path: '/',
    maxAge: contentSessionSeconds * 1000,
  });
}

export function contentUrl(origin: string, prefix: string, requested: string, search = ''): URL {
  const url = new URL(origin);
  url.pathname = prefix + requested.split('/').map(encodeURIComponent).join('/');
  url.search = search;
  return url;
}
