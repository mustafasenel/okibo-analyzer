'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Copy, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { createApiKey, revokeApiKey } from '@/app/admin/(protected)/api-keys/actions';

interface CompanyOption { id: string; name: string; code: string }
interface KeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  companyName: string;
  companyCode: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('tr-TR') : '—');

export function ApiKeysManager({ companies, keys }: { companies: CompanyOption[]; keys: KeyRow[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [companyId, setCompanyId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [revokeId, setRevokeId] = useState<string | null>(null);

  const submit = () => {
    setError('');
    startTransition(async () => {
      const res = await createApiKey(companyId, name);
      if (res.success) {
        setPlaintext(res.plaintext);
        setCopied(false);
        setName('');
        router.refresh();
      } else {
        setError(res.error || 'İşlem başarısız.');
      }
    });
  };

  const closeKeyDialog = () => { setPlaintext(null); setCopied(false); setCopyError(''); };

  const copy = async () => {
    if (!plaintext) return;
    try {
      await navigator.clipboard.writeText(plaintext);
      setCopied(true);
      setCopyError('');
    } catch {
      // Dialog açıkken sayfadaki hata bandı görünmez; mesaj dialogun içinde
      setCopyError('Kopyalanamadı; anahtarı elle seçip kopyalayın.');
    }
  };

  const confirmRevoke = () => {
    if (!revokeId) return;
    const id = revokeId;
    setRevokeId(null);
    startTransition(async () => {
      const res = await revokeApiKey(id);
      if (!res.success) setError(res.error || 'İptal edilemedi.');
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">API Anahtarları</h1>
        <p className="text-sm text-muted-foreground">Firma başına API anahtarları. Düz metin yalnız oluşturulurken bir kez gösterilir.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
        <div className="grid gap-2">
          <Label htmlFor="apiKeyCompany">Firma</Label>
          <select
            id="apiKeyCompany"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="h-9 min-w-[220px] rounded-md border border-input bg-transparent px-3 text-sm"
          >
            <option value="">Firma seçin…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="apiKeyName">Ad</Label>
          <Input id="apiKeyName" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Örn: PHP entegrasyonu" className="w-[260px]" />
        </div>
        <Button onClick={submit} disabled={isPending || !companyId}>
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Oluştur
        </Button>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</p>}

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Firma</TableHead>
              <TableHead>Ad</TableHead>
              <TableHead>Önek</TableHead>
              <TableHead>Oluşturma</TableHead>
              <TableHead>Son kullanım</TableHead>
              <TableHead>Durum</TableHead>
              <TableHead className="w-[110px] text-right">İşlemler</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">Henüz anahtar yok.</TableCell></TableRow>
            ) : keys.map((k) => (
              <TableRow key={k.id}>
                <TableCell className="font-medium">{k.companyName} <span className="text-xs text-muted-foreground">{k.companyCode}</span></TableCell>
                <TableCell>{k.name}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{k.keyPrefix}…</TableCell>
                <TableCell className="text-sm">{fmt(k.createdAt)}</TableCell>
                <TableCell className="text-sm">{fmt(k.lastUsedAt)}</TableCell>
                <TableCell>{k.revokedAt ? <Badge variant="secondary">İptal</Badge> : <Badge>Aktif</Badge>}</TableCell>
                <TableCell className="text-right">
                  {!k.revokedAt && (
                    <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700" disabled={isPending} onClick={() => setRevokeId(k.id)}>İptal Et</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Düz metin yalnız burada, bir kez */}
      <Dialog open={plaintext !== null} onOpenChange={(o) => !o && closeKeyDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anahtar oluşturuldu</DialogTitle>
            <DialogDescription className="text-red-600 font-medium">Bu anahtar bir daha gösterilmeyecek.</DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <code className="block break-all rounded-md border bg-muted px-3 py-2 font-mono text-sm select-all">{plaintext}</code>
            {copyError && <p className="mt-2 text-sm text-red-600">{copyError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={copy}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Kopyalandı' : 'Kopyala'}
            </Button>
            <Button onClick={closeKeyDialog}>Kapat</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!revokeId} onOpenChange={(o) => !o && setRevokeId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Anahtarı iptal et</AlertDialogTitle>
            <AlertDialogDescription>Bu anahtarı iptal etmek istediğinizden emin misiniz? Anahtar anında geçersiz olur ve geri alınamaz.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Vazgeç</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRevoke} className="bg-red-600 hover:bg-red-700">İptal Et</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
