// Betikler için ortam değişkenlerini Next ile aynı öncelikle yükler
// (kabuk > .env.local > .env). Değer yazdırmaz.
// `.env` içindeki DATABASE_URL tırnaklı ve `&` içeriyor; el yazımı ayrıştırıcı yerine
// Next'in kendi yükleyicisi kullanılır.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { loadEnvConfig } = require('@next/env');
loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });
