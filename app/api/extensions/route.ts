import { NextRequest, NextResponse } from 'next/server';
import { getExtensionRegistry, ExtensionManifest } from '@/lib/extensions/registry';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const registry = getExtensionRegistry();
  const resolveId = req.nextUrl.searchParams.get('resolve');
  if (resolveId) {
    try {
      const order = registry.resolveDependencies(resolveId);
      return NextResponse.json({ targetId: resolveId, executionOrder: order });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Dependency resolution failed' },
        { status: 400 },
      );
    }
  }

  return NextResponse.json({ extensions: registry.list() });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;

  try {
    const manifest = (await req.json()) as ExtensionManifest;
    const registry = getExtensionRegistry();
    registry.register({ ...manifest, builtIn: false });
    const resolved = registry.resolveDependencies(manifest.id);
    writeAuditLog({
      userId: auth.user.id,
      action: 'extension.register',
      resourceType: 'extension',
      resourceId: manifest.id,
    });
    return NextResponse.json({ ok: true, extension: manifest, dependencyCount: resolved.length - 1 }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to register extension' },
      { status: 400 },
    );
  }
}
