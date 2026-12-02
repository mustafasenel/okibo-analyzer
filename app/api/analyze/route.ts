import { analyzePage, resolveModels } from '@/lib/server/openrouter';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
    try {
        const formData = await req.formData();
        const image = formData.get("image") as File | null;
        // Kopyalanabilir PDF'lerde görsel yerine sayfanın metin katmanı gelir.
        const pageText = (formData.get("text") as string | null)?.trim() || null;
        const companyCode = formData.get("companyCode") as string | null;

        if (!image && !pageText) {
            return new Response(JSON.stringify({ error: "No image or text provided" }), { status: 400 });
        }

        // Sunucu yapılandırması eksikse net hata ver (aksi halde OpenRouter 401 döner ve
        // istemciye anlamsız bir 500 olarak yansır).
        if (!process.env.OPENROUTER_API_KEY) {
            console.error("OPENROUTER_API_KEY tanımlı değil — sunucu ortam değişkenlerini kontrol edin.");
            return new Response(
                JSON.stringify({ error: "Sunucu yapılandırması eksik: analiz servisi anahtarı tanımlı değil. Lütfen yöneticiyle iletişime geçin." }),
                { status: 503, headers: { "Content-Type": "application/json" } }
            );
        }

        // Model seçimi ve yedek model, istek/yeniden deneme/JSON ayrıştırma lib/server/openrouter.ts içinde.
        const models = await resolveModels(companyCode);
        const result = await analyzePage({
            text: pageText,
            image: pageText ? null : Buffer.from(await image!.arrayBuffer()),
            models,
        });

        if (!result.ok) {
            if (result.reason === 'NO_FALLBACK') {
                return new Response(
                    JSON.stringify({ error: "Analiz başarısız oldu ve tanımlı bir yedek model yok." }),
                    { status: 502, headers: { "Content-Type": "application/json" } }
                );
            }
            return new Response(
                JSON.stringify({ error: "Analiz başarısız oldu. Lütfen sayfayı yeniden çekip tekrar deneyin." }),
                { status: 502, headers: { "Content-Type": "application/json" } }
            );
        }

        return new Response(JSON.stringify(result.data), {
            headers: {
                "Content-Type": "application/json",
                "X-Model-Used": result.usedModel,
                "X-Input-Mode": pageText ? "text" : "image",
            },
        });

    } catch (error) {
        console.error("Error processing request:", error);
        return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
    }
}
