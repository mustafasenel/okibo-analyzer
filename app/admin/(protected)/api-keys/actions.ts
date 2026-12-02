'use server';

import { getServerSession } from 'next-auth';
import { revalidatePath } from 'next/cache';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';
import { generateApiKey } from '@/lib/api-key';

const OBJECT_ID = /^[0-9a-f]{24}$/i;

export async function createApiKey(companyId: string, name: string) {
  const session = await getServerSession(authOptions);
  if (!session) return { success: false as const, error: 'Yetkisiz.' };

  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 2 || cleanName.length > 60) {
    return { success: false as const, error: 'Ad 2-60 karakter olmalıdır.' };
  }
  if (typeof companyId !== 'string' || !OBJECT_ID.test(companyId)) {
    return { success: false as const, error: 'Geçersiz firma.' };
  }
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return { success: false as const, error: 'Firma bulunamadı.' };

    const { plaintext, keyHash, keyPrefix } = generateApiKey();
    await prisma.apiKey.create({ data: { companyId, name: cleanName, keyHash, keyPrefix } });
    revalidatePath('/admin/api-keys');
    return { success: true as const, plaintext, prefix: keyPrefix };
  } catch {
    // düz metin ve hata ayrıntısı loglanmaz
    return { success: false as const, error: 'Anahtar oluşturulamadı.' };
  }
}

export async function revokeApiKey(id: string) {
  const session = await getServerSession(authOptions);
  if (!session) return { success: false as const, error: 'Yetkisiz.' };

  if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
    return { success: false as const, error: 'Geçersiz anahtar.' };
  }
  try {
    const res = await prisma.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count === 0) return { success: false as const, error: 'Anahtar bulunamadı ya da zaten iptal edilmiş.' };
    revalidatePath('/admin/api-keys');
    return { success: true as const };
  } catch {
    return { success: false as const, error: 'Anahtar iptal edilemedi.' };
  }
}
