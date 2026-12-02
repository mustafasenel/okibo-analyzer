// Sayfa sonuçlarının fatura olarak birleştirilmesi.
// app/page.tsx içindeki saveAndContinue ile birebir aynı mantık (o dosyaya dokunulmaz).

import { normalizePageItems } from './normalize';

export interface PageAnalysisResult {
    invoice_meta?: any;
    invoice_summary?: any;
    invoice_data?: any[];
}

export interface AssembledInvoice {
    invoiceMeta: any;
    invoiceData: { page: number; items: any[] }[];
    invoiceSummary: any | null;
}

/** `okResults`: yalnız başarılı sayfaların sonuçları, sayfa sırasıyla. */
export function assembleInvoice(okResults: { result?: PageAnalysisResult | null }[]): AssembledInvoice {
    const invoiceMeta = okResults.find(p => p.result?.invoice_meta)?.result?.invoice_meta ?? {};
    const invoiceSummary = [...okResults].reverse().find(p => p.result?.invoice_summary)?.result?.invoice_summary ?? null;
    const invoiceData = okResults.map((p, index) => ({
        page: index + 1,
        items: normalizePageItems(p.result?.invoice_data || []),
    }));
    return { invoiceMeta, invoiceData, invoiceSummary };
}
