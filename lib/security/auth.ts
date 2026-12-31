import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { users, sessions, auditLogs } from '@/db/schema';
import { newId, randomToken, sha256Hex } from '@/lib/security/crypto';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createUserSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = randomToken(32);
  const tokenHash = sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.insert(sessions)
    .values({
      id: newId('sess'),
      userId,
      tokenHash,
      expiresAt,
      createdAt: now.toISOString(),
    })
    .run();

  return { token, expiresAt };
}

export function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }
  return null;
}

export function getAuthenticatedUser(req: NextRequest): AuthUser | null {
  const token = extractBearerToken(req);
  if (!token) return null;

  const db = getDb();
  const tokenHash = sha256Hex(token);
  const session = db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();
  if (!session) return null;

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    db.delete(sessions).where(eq(sessions.id, session.id)).run();
    return null;
  }

  const user = db.select().from(users).where(eq(users.id, session.userId)).get();
  if (!user) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: (user.role as AuthUser['role']) || 'viewer',
  };
}

export function requireAuth(
  req: NextRequest,
  allowedRoles?: Array<'admin' | 'editor' | 'viewer'>,
): { user: AuthUser } | { error: NextResponse } {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return {
      error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    };
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      error: NextResponse.json({ error: 'Insufficient permissions for this action' }, { status: 403 }),
    };
  }
  return { user };
}

export function revokeSession(req: NextRequest): void {
  const token = extractBearerToken(req);
  if (!token) return;
  const db = getDb();
  db.delete(sessions).where(eq(sessions.tokenHash, sha256Hex(token))).run();
}

export function writeAuditLog(params: {
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): void {
  try {
    const db = getDb();
    db.insert(auditLogs)
      .values({
        id: newId('aud'),
        userId: params.userId ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? '',
        detailsJson: JSON.stringify(params.details ?? {}),
        ipAddress: params.ipAddress ?? '',
        createdAt: new Date().toISOString(),
      })
      .run();
  } catch {
    // Audit log failure should never crash a primary handler
  }
}

// In-memory sliding-window rate limiter anchored on globalThis
const globalRate = globalThis as typeof globalThis & {
  __pinpilotRateBuckets?: Map<string, number[]>;
};
const rateBuckets: Map<string, number[]> = (globalRate.__pinpilotRateBuckets ??= new Map<string, number[]>());

export function checkRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000,
): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateBuckets.get(key) ?? []).filter((ts: number) => ts > cutoff);
  if (existing.length >= maxRequests) {
    rateBuckets.set(key, existing);
    return { allowed: false, remaining: 0 };
  }
  existing.push(now);
  rateBuckets.set(key, existing);
  if (rateBuckets.size > 5000) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey) rateBuckets.delete(oldestKey);
  }
  return { allowed: true, remaining: maxRequests - existing.length };
}

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}

/**
 * Ensures a resolved file path strictly stays inside baseDir (blocks path traversal).
 */
export function resolveConfinedPath(baseDir: string, unsafeFilename: string): string {
  const cleanName = path.basename(unsafeFilename).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleanName || cleanName === '.' || cleanName === '..') {
    throw new Error('Invalid filename');
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, cleanName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked');
  }
  return resolved;
}
