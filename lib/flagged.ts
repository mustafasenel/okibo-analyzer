// İşaretli (şüpheli) hücrelerin sunucu tarafı bileşimi.
// app/review/page.tsx içindeki `allSuspicious` + `buildFlaggedPayload` ile birebir aynı mantık
// (o dosyaya dokunulmaz). Map ekleme sırası ve üzerine yazma davranışı korunmalıdır.

import { findSuspiciousCells, cellKey, type SuspicionField, type SuspicionReason } from './suspicion';
import { findCulpritLine, findOutlierLines } from './reconcile';

export interface FlaggedCell {
    page: number;   // 1 tabanlı
    row: number;    // 1 tabanlı
    field: string;
    reason: string;
    product: string;
    articleNumber: string;
    value: any;
}

export function buildFlaggedCells(
    invoiceData: { items: any[] }[],
    invoiceSummary: any | null | undefined
): FlaggedCell[] {
    // suspicious (review/page.tsx:96-103): ilk gelen gerekçe kalır
    const map = new Map<string, SuspicionReason | 'lineBreaksTotal' | 'outlierLine'>();
    findSuspiciousCells(invoiceData).forEach(c => {
        const key = cellKey(c.page, c.row, c.field);
        if (!map.has(key)) map.set(key, c.reason);
    });

    // culprit (113-116) ve outliers (119-122)
    const culprit = findCulpritLine(invoiceData, invoiceSummary?.total_net ?? invoiceSummary?.Zwischensumme);
    const outliers = invoiceSummary?.total_net ? [] : findOutlierLines(invoiceData);

    // allSuspicious (125-136): önce şüphe, sonra culprit, sonra outlier; sonrakiler üzerine yazar
    if (culprit) {
        for (const field of ['Netto', 'Menge'] as SuspicionField[]) {
            map.set(cellKey(culprit.page, culprit.row, field), 'lineBreaksTotal');
        }
    }
    outliers.forEach(o => {
        map.set(cellKey(o.page, o.row, 'Netto'), 'outlierLine');
    });

    // buildFlaggedPayload (177-190)
    return [...map.keys()].map(key => {
        const [page, row, field] = key.split(':');
        const item = invoiceData[Number(page)]?.items?.[Number(row)];
        return {
            page: Number(page) + 1,
            row: Number(row) + 1,
            field,
            reason: map.get(key) ?? 'manual',
            product: item?.ArtikelBez ?? '',
            articleNumber: item?.ArtikelNumber ?? '',
            value: item ? (item as any)[field] : null,
        };
    });
}
