// Sunucu tarafı imzalı Cloudinary yüklemesi. Kimlik bilgisi `CLOUDINARY_URL`'den bir kez
// ayrıştırılır ve HER çağrıya açıkça verilir; süreç geneli `cloudinary.config()` durumuna
// güvenilmez (başka bir modül onu bozabilir). Göreli import kuralı: `@/` ve `next/*` yok.
import { randomBytes } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';

const FOLDER = 'okibo-api';
const TAGS = ['api'];
const ATTEMPTS = 3;
const RETRY_DELAY_MS = 1000;

export type CloudinaryResourceType = 'image' | 'raw';

export interface CloudinaryRef {
  url: string;
  publicId: string;
  resourceType: CloudinaryResourceType;
}

export interface DestroyResult {
  publicId: string;
  result: string; // 'ok' | 'not found' | 'error'
}

interface Creds {
  cloud_name: string;
  api_key: string;
  api_secret: string;
}

let creds: Creds | null = null;

function getCreds(): Creds {
  if (creds) return creds;
  const raw = process.env.CLOUDINARY_URL;
  if (!raw) throw new Error('CLOUDINARY_URL is not set');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('CLOUDINARY_URL is invalid');
  }
  const c = {
    cloud_name: u.hostname,
    api_key: decodeURIComponent(u.username),
    api_secret: decodeURIComponent(u.password),
  };
  if (u.protocol !== 'cloudinary:' || !c.cloud_name || !c.api_key || !c.api_secret) {
    throw new Error('CLOUDINARY_URL is invalid');
  }
  creds = c;
  return c;
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

async function uploadBuffer(
  buf: Buffer,
  options: Record<string, unknown>,
  resourceType: CloudinaryResourceType,
): Promise<CloudinaryRef> {
  const c = getCreds();
  // public_id bir kez üretilir ve her denemede aynı kalır (overwrite): sunucu dosyayı kaydettikten sonra
  // gelen bir zaman aşımı/5xx yeniden denemesi izlenmeyen ikinci bir kopya bırakmaz, üzerine yazar.
  const publicId = randomBytes(12).toString('hex');
  let lastErr: { message?: string; http_code?: number } | undefined;
  // (isRetryableCloudinaryError aşağıda; kodsuz ağ hataları ve 5xx yeniden denenir)
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { ...c, folder: FOLDER, tags: TAGS, resource_type: resourceType, public_id: publicId, overwrite: true, ...options },
          (err, result) => {
            if (err || !result) reject(err ?? { message: 'empty result' });
            else resolve(result);
          },
        );
        stream.end(buf);
      });
      return { url: res.secure_url, publicId: res.public_id, resourceType };
    } catch (e) {
      lastErr = (e ?? {}) as { message?: string; http_code?: number };
      const code = lastErr.http_code;
      // 4xx (429 hariç) yeniden denemeyle düzelmez.
      if (!isRetryableCloudinaryError(code)) break;
      if (attempt < ATTEMPTS) await sleep(RETRY_DELAY_MS);
    }
  }
  throw new Error(`Cloudinary upload failed: ${lastErr?.http_code ?? ''} ${lastErr?.message ?? ''}`);
}

/** Sayfa görselini (JPEG) `image` olarak yükler. `name` yalnız bağlam içindir (public_id rastgele üretilir). */
export async function uploadPageImage(buf: Buffer, name: string): Promise<CloudinaryRef> {
  void name;
  return uploadBuffer(buf, {}, 'image');
}

/**
 * Kaynak PDF'i `raw` olarak, uzantısız public id ile yükler (hesapta `.pdf` teslimi 401 veriyor).
 * `public_id` rastgele ve uzantısız üretilir (uploadBuffer).
 */
export async function uploadSourcePdfRaw(buf: Buffer, name: string, pageCount: number): Promise<CloudinaryRef> {
  return uploadBuffer(buf, { context: { pages: String(pageCount), name: name.replace(/[|=]/g, '_') } }, 'raw');
}

/** Hiç fırlatmaz; hata yalnız publicId ile loglanır. */
export async function destroyQuietly(refs: Array<{ publicId: string; resourceType: CloudinaryResourceType }>): Promise<DestroyResult[]> {
  const out: DestroyResult[] = [];
  for (const ref of refs) {
    try {
      const r = await cloudinary.uploader.destroy(ref.publicId, { ...getCreds(), resource_type: ref.resourceType, invalidate: true });
      out.push({ publicId: ref.publicId, result: String(r?.result ?? 'unknown') });
    } catch {
      console.error(`[cloudinary] destroy failed: ${ref.publicId}`);
      out.push({ publicId: ref.publicId, result: 'error' });
    }
  }
  return out;
}

/**
 * Bir yükleme hatası yeniden denenmeli mi?
 * 4xx kalıcıdır (kimlik, boyut, biçim) — yeniden denemek boşuna. İstisnalar:
 * 408 ve 429 geçicidir; SDK kendi zaman aşımını (60 sn) `http_code: 499` olarak
 * bildirir (node_modules/cloudinary/lib/uploader.js), yavaş ağda büyük dosyada olur.
 * Kodsuz hatalar (ağ) ve 5xx yeniden denenir.
 */
export function isRetryableCloudinaryError(code: unknown): boolean {
  if (typeof code !== 'number') return true;
  if (code === 408 || code === 429 || code === 499) return true;
  return !(code >= 400 && code < 500);
}
