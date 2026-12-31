import fs from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';
import { getUploadsDir } from '@/lib/db';
import { resolveConfinedPath } from '@/lib/security/auth';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  try {
    const safePath = resolveConfinedPath(getUploadsDir(), filename);
    if (!fs.existsSync(safePath)) {
      return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    }
    const bytes = fs.readFileSync(safePath);
    const lower = filename.toLowerCase();
    const contentType = lower.endsWith('.svg')
      ? 'image/svg+xml'
      : lower.endsWith('.png')
        ? 'image/png'
        : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
          ? 'image/jpeg'
          : 'application/octet-stream';

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Invalid asset path' }, { status: 400 });
  }
}
