// API anahtarı yardımcılarının testi (plan T3).
// Çalıştır: npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/test-api-key.ts
import { generateApiKey, hashApiKey, parseBearer, isWellFormedKey, safeEqualHex } from '../lib/api-key';
import { API_KEY_REGEX, KEY_PREFIX_LENGTH } from '../lib/api-v1/limits';

let pass = 0, fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log(`${ok ? '✅' : '❌'} ${name} → ${JSON.stringify(actual)}${ok ? '' : ' (beklenen: ' + JSON.stringify(expected) + ')'}`);
    ok ? pass++ : fail++;
}

const a = generateApiKey();
const b = generateApiKey();

console.log('--- uretim ---');
check('uretilen_anahtar_bicimi', API_KEY_REGEX.test(a.plaintext), true);
check('uretilen_anahtar_uzunluk_47', a.plaintext.length, 47);
check('prefix_ilk_12', a.keyPrefix, a.plaintext.slice(0, KEY_PREFIX_LENGTH));
check('prefix_uzunluk_12', a.keyPrefix.length, 12);
check('hash_64_hex', /^[0-9a-f]{64}$/.test(a.keyHash), true);
check('hash_deterministik', hashApiKey(a.plaintext), a.keyHash);
check('hash_bilinen_deger', hashApiKey('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
check('iki_anahtar_farkli', a.plaintext !== b.plaintext && a.keyHash !== b.keyHash, true);

console.log('\n--- parseBearer ---');
check('parseBearer_gecerli "Bearer x"', parseBearer('Bearer x'), 'x');
check('parseBearer_gecerli "bearer  x "', parseBearer('bearer  x '), 'x');
check('parseBearer_gecersiz undefined', parseBearer(undefined), null);
check('parseBearer_gecersiz null', parseBearer(null), null);
check('parseBearer_gecersiz ""', parseBearer(''), null);
check('parseBearer_gecersiz "Bearer"', parseBearer('Bearer'), null);
check('parseBearer_gecersiz "Bearer "', parseBearer('Bearer '), null);
check('parseBearer_gecersiz "Basic x"', parseBearer('Basic x'), null);
check('parseBearer_gecersiz "Bearer a b"', parseBearer('Bearer a b'), null);
check('parseBearer_gecerli "Bearer\\tx"', parseBearer('Bearer\tx'), 'x');

console.log('\n--- bicim_kontrolu ---');
const body43 = a.plaintext.slice(4);
check('bicim_kontrolu gecerli', isWellFormedKey(a.plaintext), true);
check('bicim_kontrolu yanlis onek', isWellFormedKey('okx_' + body43), false);
check('bicim_kontrolu 42 karakter', isWellFormedKey('okb_' + body43.slice(1)), false);
check('bicim_kontrolu 44 karakter', isWellFormedKey('okb_' + body43 + 'A'), false);
check('bicim_kontrolu + iceren', isWellFormedKey('okb_+' + body43.slice(1)), false);
check('bicim_kontrolu basta fazla karakter (^ capasi)', isWellFormedKey('X' + a.plaintext), false);

console.log('\n--- safeEqualHex ---');
check('safeEqualHex esit', safeEqualHex(a.keyHash, hashApiKey(a.plaintext)), true);
check('safeEqualHex farkli', safeEqualHex(a.keyHash, b.keyHash), false);
let threw = false, res: boolean | undefined;
try { res = safeEqualHex(a.keyHash, a.keyHash.slice(1)); } catch { threw = true; }
check('safeEqualHex farkli uzunluk false', res, false);
check('safeEqualHex farkli uzunluk exception yok', threw, false);

console.log(`\nSonuç: ${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
