// Cloudinary yükleme hatası sınıflandırması (yeniden deneme kuralı).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-cloudinary-retry.ts
import { isRetryableCloudinaryError } from '../lib/server/cloudinary-server';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

// Geçici hatalar yeniden denenir
check('499 SDK zaman aşımı yeniden denenir', isRetryableCloudinaryError(499), true);
check('408 istek zaman aşımı yeniden denenir', isRetryableCloudinaryError(408), true);
check('429 hız sınırı yeniden denenir', isRetryableCloudinaryError(429), true);
check('500 yeniden denenir', isRetryableCloudinaryError(500), true);
check('503 yeniden denenir', isRetryableCloudinaryError(503), true);
check('kodsuz ağ hatası yeniden denenir', isRetryableCloudinaryError(undefined), true);
// Kalıcı hatalar denenmez
check('400 denenmez', isRetryableCloudinaryError(400), false);
check('401 denenmez', isRetryableCloudinaryError(401), false);
check('403 denenmez', isRetryableCloudinaryError(403), false);
check('413 dosya büyük denenmez', isRetryableCloudinaryError(413), false);

console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail > 0 ? 1 : 0);
