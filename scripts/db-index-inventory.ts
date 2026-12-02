// Salt okunur index envanteri: canlı DB'deki index'leri şemanın beyan ettikleriyle karşılaştırır.
// Hiçbir şey yazmaz. EXTRA (şemada olmayan index) varsa exit 2.
// Çalıştırma: ALLOW_DB_TEST=1 npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' scripts/db-index-inventory.ts
import './lib/load-env';
import { PrismaClient } from '@prisma/client';

if (process.env.ALLOW_DB_TEST !== '1') {
    console.error('ALLOW_DB_TEST=1 olmadan çalışmaz.');
    process.exit(1);
}

type Expected = { key: Record<string, number>; unique: boolean };

const EXPECTED: Record<string, Expected[]> = {
    Company: [{ key: { code: 1 }, unique: true }],
    Model: [{ key: { openrouterId: 1 }, unique: true }],
    Admin: [{ key: { email: 1 }, unique: true }],
    Invoice: [
        { key: { companyCode: 1, status: 1 }, unique: false },
        { key: { companyCode: 1, createdAt: 1 }, unique: false },
    ],
    ApiKey: [
        { key: { keyHash: 1 }, unique: true },
        { key: { companyId: 1 }, unique: false },
    ],
    ApiAnalysis: [
        { key: { companyId: 1, status: 1 }, unique: false },
        { key: { expiresAt: 1 }, unique: false },
    ],
    Package: [],
    InvoiceImage: [],
};

type RawIndex = { name: string; key: Record<string, unknown>; unique?: boolean; [k: string]: unknown };

const sig = (key: Record<string, unknown>, unique: boolean) => `${JSON.stringify(key)}${unique ? 'u' : ''}`;

async function main() {
    const prisma = new PrismaClient();
    let extra = 0;
    let missing = 0;
    try {
        const cols = (await prisma.$runCommandRaw({ listCollections: 1, nameOnly: true, filter: { type: 'collection' } })) as any;
        const names: string[] = cols.cursor.firstBatch.map((c: { name: string }) => c.name).sort();

        for (const name of names) {
            const res = (await prisma.$runCommandRaw({ listIndexes: name })) as any;
            const indexes: RawIndex[] = res.cursor.firstBatch;
            const known = Object.prototype.hasOwnProperty.call(EXPECTED, name);
            if (!known) console.log(`INFO ${name} şemada yok`);

            for (const ix of indexes) {
                const { name: ixName, key, v, ...opts } = ix;
                void v;
                console.log(`INDEX ${name} ${ixName} ${JSON.stringify(key)} ${JSON.stringify(opts)}`);
            }

            const actual = indexes.filter((ix) => ix.name !== '_id_');
            if (!known) continue;

            const expectedSigs = EXPECTED[name].map((e) => sig(e.key, e.unique));
            const actualSigs = actual.map((ix) => sig(ix.key, ix.unique === true));
            for (const ix of actual) {
                if (!expectedSigs.includes(sig(ix.key, ix.unique === true))) {
                    extra++;
                    console.log(`EXTRA ${name} ${ix.name} ${JSON.stringify(ix.key)}${ix.unique ? ' unique' : ''}`);
                }
            }
            for (const e of EXPECTED[name]) {
                if (!actualSigs.includes(sig(e.key, e.unique))) {
                    missing++;
                    console.log(`MISSING ${name} ${JSON.stringify(e.key)}${e.unique ? ' unique' : ''}`);
                }
            }
        }

        for (const name of Object.keys(EXPECTED)) {
            if (!names.includes(name) && EXPECTED[name].length > 0) {
                for (const e of EXPECTED[name]) {
                    missing++;
                    console.log(`MISSING ${name} ${JSON.stringify(e.key)}${e.unique ? ' unique' : ''} (koleksiyon yok)`);
                }
            }
        }
    } finally {
        await prisma.$disconnect();
    }
    console.log(`SUMMARY extra=${extra} missing=${missing}`);
    process.exit(extra > 0 ? 2 : 0);
}

main().catch((e) => {
    console.error('HATA', e instanceof Error ? e.message : String(e));
    process.exit(1);
});
