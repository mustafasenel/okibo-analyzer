import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./i18n.ts');

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Sunucu PDF render'ı (lib/server/pdf-node.ts): bundle'a alınmaz, node_modules'tan yüklenir
  serverExternalPackages: ['pdfjs-dist', '@napi-rs/canvas'],
  // 100 sayfalık faturanın kaydı (saveInvoice) varsayılan 1 MB sınırını aşabiliyor
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  
  // PWA için gerekli headers
  async headers() {
    return [
      {
        source: '/manifest.json',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/manifest+json',
          },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
