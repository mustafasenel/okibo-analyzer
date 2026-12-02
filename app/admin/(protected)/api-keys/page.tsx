import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';
import { ApiKeysManager } from '@/components/admin/ApiKeysManager';

export const dynamic = 'force-dynamic';

export default async function ApiKeysPage() {
  // Layout'taki kontrole ek olarak: kısmi render'da layout atlanabilir; firma kodları
  // ve anahtar önekleri oturumsuz isteğe gitmesin.
  const session = await getServerSession(authOptions);
  if (!session) redirect('/admin/login');

  const [companies, keys] = await Promise.all([
    prisma.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
    // keyHash KESİNLİKLE seçilmez
    prisma.apiKey.findMany({
      select: { id: true, companyId: true, name: true, keyPrefix: true, createdAt: true, lastUsedAt: true, revokedAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const byId = new Map(companies.map((c) => [c.id, c]));
  const rows = keys.map((k) => ({
    id: k.id,
    name: k.name,
    keyPrefix: k.keyPrefix,
    companyName: byId.get(k.companyId)?.name ?? '(silinmiş firma)',
    companyCode: byId.get(k.companyId)?.code ?? '',
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
    revokedAt: k.revokedAt ? k.revokedAt.toISOString() : null,
  }));
  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-8">
      <ApiKeysManager companies={companies} keys={rows} />
    </div>
  );
}
