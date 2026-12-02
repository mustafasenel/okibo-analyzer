// API anahtarı üretimi, hash ve doğrulama yardımcıları (plan §1, §3). Yalnız göreli import.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { API_KEY_REGEX, KEY_PREFIX_LENGTH } from './api-v1/limits';

const KEY_PREFIX = 'okb_';

export interface GeneratedApiKey {
    plaintext: string; // yalnız bir kez gösterilir, saklanmaz
    keyHash: string;
    keyPrefix: string;
}

export function hashApiKey(plaintext: string): string {
    return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

export function generateApiKey(): GeneratedApiKey {
    const plaintext = KEY_PREFIX + randomBytes(32).toString('base64url');
    return {
        plaintext,
        keyHash: hashApiKey(plaintext),
        keyPrefix: plaintext.slice(0, KEY_PREFIX_LENGTH),
    };
}

// "Bearer <token>" (şema büyük/küçük harf duyarsız) → token; aksi halde null.
export function parseBearer(header: string | null | undefined): string | null {
    if (!header) return null;
    const m = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
    return m ? m[1] : null;
}

export function isWellFormedKey(key: string): boolean {
    return API_KEY_REGEX.test(key);
}

// Sabit zamanlı karşılaştırma; uzunluk farkında exception fırlatmadan false döner.
export function safeEqualHex(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
}
