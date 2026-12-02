// API v1 DTO'ları (plan §4). Yalnız göreli import ve `import type`.
import type { Status } from '@prisma/client';

export type InvoiceStatus = Status;

export interface PageReport {
    /** İstekteki sıra (1..pageCount): dosya sırası, sonra PDF sayfa sırası */
    index: number;
    /** invoiceData/images içindeki yeniden numaralanmış sayfa (1..okPages); okunamayan sayfada null */
    pageNumber: number | null;
    fileName: string;
    pdfPage: number;
    status: 'ok' | 'failed';
    inputMode?: 'text' | 'image';
    model?: string;
    itemCount?: number;
    durationMs?: number;
    imageUploaded?: boolean;
    error?: string;
}

export interface InvoiceItem {
    ArtikelNumber: string;
    ArtikelBez: string;
    Kolli: number;
    Inhalt: number;
    Menge: number;
    Preis: number;
    Netto: number;
    MwSt: number;
    originalNetto?: number;
    [key: string]: unknown;
}

export interface InvoiceDataPage {
    page: number;
    items: InvoiceItem[];
}

export interface InvoiceSummary {
    total_net: number;
    total_vat: number;
    total_gross: number;
    [key: string]: unknown;
}

// Tek kaynak lib/flagged.ts: sunucunun ürettiği hücreler mobil ile birebir aynı biçimde.
export type { FlaggedCell } from '../flagged';
import type { FlaggedCell } from '../flagged';

export interface PageImage {
    pageNumber: number;
    url: string;
}

export interface SourcePdfInfo {
    /** Detay yanıtında saklandığı gibi döner; analiz yanıtında olmayabilir */
    publicId?: string;
    url: string;
    originalName: string;
    pageCount: number;
    sizeBytes: number;
}

export interface AnalyzeResponse {
    analysisId: string;
    expiresAt: string;
    pageCount: number;
    okPages: number;
    failedPages: number;
    creditMultiplier: number;
    creditsCost: number;
    modelUsed: string | null;
    pages: PageReport[];
    result: {
        invoiceMeta: Record<string, unknown>;
        invoiceData: InvoiceDataPage[];
        invoiceSummary: InvoiceSummary;
        flaggedCells: FlaggedCell[];
    };
    images: PageImage[];
    sourcePdfs: SourcePdfInfo[];
}

export interface UsageSnapshot {
    usedCredits: number;
    remainingCredits: number;
}

export interface SaveResponse {
    invoiceId: string;
    status: InvoiceStatus;
    creditsCharged: number;
    usage: UsageSnapshot;
    replayed: boolean;
}

export interface InvoiceListItem {
    id: string;
    createdAt: string;
    status: InvoiceStatus;
    source: string | null;
    modelUsed: string | null;
    creditsCost: number;
    invoiceMeta: Record<string, unknown>;
    invoiceSummary: InvoiceSummary | null;
}

export interface InvoiceListResponse {
    data: InvoiceListItem[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface InvoiceImage {
    pageNumber: number;
    url: string;
    publicId: string;
    originalName: string | null;
}

export interface InvoiceDetail {
    id: string;
    companyCode: string;
    createdAt: string;
    status: InvoiceStatus;
    source: string | null;
    modelUsed: string | null;
    creditsCost: number;
    invoiceMeta: Record<string, unknown>;
    invoiceData: InvoiceDataPage[];
    invoiceSummary: InvoiceSummary | null;
    flaggedCells: FlaggedCell[] | null;
    sourcePdfs: SourcePdfInfo[] | null;
    images: InvoiceImage[];
}

export interface DeleteResponse {
    deleted: true;
    id: string;
}

export interface UsageResponse {
    monthlyCredits: number;
    usedCredits: number;
    remainingCredits: number;
    creditMultiplier: number;
    modelName: string | null;
    periodStartedAt: string;
    nextResetAt: string;
    days: { date: string; credits: number }[];
}
