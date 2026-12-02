// API v1 sabitleri (plan §1). Yalnız göreli import.

export const API_KEY_REGEX = /^okb_[A-Za-z0-9_-]{43}$/;
export const KEY_PREFIX_LENGTH = 12;

export const ANALYSIS_TTL_MS = 24 * 60 * 60 * 1000;

export const ANALYZE_MAX_PER_HOUR = 60;
// Anahtar başına 1: global tavan 2 iken tek market tüm kapasiteyi tutup diğerlerini
// SERVER_BUSY'ye düşüremesin (en az iki market aynı anda analiz yapabilir).
export const ANALYZE_MAX_CONCURRENT = 1;
// 100 sayfalık istekte tepe bellek ≈ 348 MB (plan §1); 2 eşzamanlı ≈ 700 MB,
// yani 30 sayfa × 4 istek ile aynı bütçe.
export const ANALYZE_MAX_CONCURRENT_GLOBAL = 2;

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 40 * 1024 * 1024;
// API'ye özel: PHP büyük PDF gönderir. Mobil sınırı (lib/pdf.ts MAX_PDF_PAGES = 30)
// bilerek ayrı tutulur; telefon tarayıcısında 100 sayfa render etmek ağır.
export const MAX_PAGES = 100;
// Sunucu PDF render tuvali tavanı (piksel). Normal fatura sayfası ~4,5 MP; dev MediaBox'lı
// bir sayfa ölçek 1'de bile yüzlerce MB tuval açardı. Aşılırsa ölçek küçültülür (< 1 olabilir).
export const MAX_RENDER_PIXELS = 25_000_000;

export const PIPELINE_CONCURRENCY = 5;
export const UPLOAD_CONCURRENCY = 3;

export const LIST_PAGE_SIZE_DEFAULT = 20;
export const LIST_PAGE_SIZE_MAX = 100;

export const SAVE_TX_RETRIES = 3;
export const SAVE_TX_BACKOFF_MS = [100, 300, 900] as const;

export const LAST_USED_THROTTLE_MS = 60000;
