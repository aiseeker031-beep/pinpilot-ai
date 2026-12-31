import { NextRequest, NextResponse } from 'next/server';
import { desc } from 'drizzle-orm';
import { createDatabaseBackup, getDb } from '@/lib/db';
import { auditLogs, apiUsage } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;

  const download = req.nextUrl.searchParams.get('download') === '1';
  if (download) {
    const backup = createDatabaseBackup();
    writeAuditLog({
      userId: auth.user.id,
      action: 'database.backup',
      resourceType: 'database',
      resourceId: backup.filename,
    });
    return new NextResponse(new Uint8Array(backup.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/x-sqlite3',
        'Content-Disposition': `attachment; filename="${backup.filename}"`,
      },
    });
  }

  const db = getDb();
  const logs = db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50).all();
  const usage = db.select().from(apiUsage).orderBy(desc(apiUsage.createdAt)).limit(50).all();

  return NextResponse.json({ auditLogs: logs, apiUsage: usage });
}
