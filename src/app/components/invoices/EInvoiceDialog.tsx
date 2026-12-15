import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../../contexts/AuthContext';
import { supabase } from '../../../lib/supabase';
import { logAuditorAction } from '../../../lib/auditorData';
import { buildEInvoice, type EInvoiceInput, type EInvoiceParty, type EInvoiceResult } from '../../../lib/einvoice';

interface EInvoiceDialogProps {
  /** Everything about the invoice except the seller, which is read fresh here. */
  invoice: Omit<EInvoiceInput, 'seller' | 'today'>;
  onClose: () => void;
}

/** Today in India, where the portal's clock runs. */
const todayInIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function MessageList({ title, messages, tone }: { title: string; messages: string[]; tone: 'error' | 'warning' }) {
  if (messages.length === 0) return null;
  const box = tone === 'error' ? 'border-destructive/25 bg-destructive/5' : 'border-warning/30 bg-warning/5';
  return (
    <div className={`rounded-lg border p-4 ${box}`}>
      <div className="text-[13px] font-semibold text-foreground mb-2">{title}</div>
      <ul className="list-disc pl-4 space-y-1.5 text-[13px] text-foreground">
        {messages.map((message) => <li key={message}>{message}</li>)}
      </ul>
    </div>
  );
}

/** Checks one invoice against the e-invoice rules and downloads its JSON. */
export function EInvoiceDialog({ invoice, onClose }: EInvoiceDialogProps) {
  const { user } = useAuth();
  const [result, setResult] = useState<EInvoiceResult | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!user?.company_id) return;
    let cancelled = false;

    const loadSeller = async (): Promise<EInvoiceParty> => {
      let row: any;
      if (user.role === 'auditor') {
        const { data, error } = await supabase.rpc('get_auditor_profile', { p_auditor_id: user.id });
        if (error || !data?.success) throw new Error(data?.error || error?.message || 'Company details not found');
        row = data.company;
      } else {
        const { data, error } = await supabase
          .from('companies')
          .select('company_name, gstin, phone, email, address, city, pin_code')
          .eq('id', user.company_id)
          .single();
        if (error) throw error;
        row = data;
      }
      return {
        name: row?.company_name || '',
        gstin: row?.gstin || '',
        address: row?.address || '',
        city: row?.city || '',
        pinCode: row?.pin_code || '',
        phone: row?.phone || '',
        email: row?.email || '',
      };
    };

    loadSeller()
      .then((seller) => {
        if (!cancelled) setResult(buildEInvoice({ ...invoice, seller, today: todayInIndia() }));
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error?.message || 'Could not load your company details.');
      });

    return () => {
      cancelled = true;
    };
  }, [invoice, user?.id, user?.role, user?.company_id]);

  const download = () => {
    if (!result?.payload) return;
    // The portal's bulk upload takes a list, even for a single invoice.
    const blob = new Blob([JSON.stringify([result.payload], null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `einvoice_${invoice.invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    logAuditorAction(user, 'invoices', 'invoices', 'download_einvoice_json', { invoiceNumber: invoice.invoiceNumber });
    toast.success('E-invoice JSON downloaded');
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center kaps-safe-overlay">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="einvoice-title"
        className="bg-card rounded-xl shadow-2xl max-w-lg w-full max-h-[92vh] flex flex-col border border-violet-200 dark:border-violet-400/20"
      >
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-violet-100 dark:border-violet-400/15">
          <div className="min-w-0">
            <h2 id="einvoice-title" className="text-[15px] font-semibold text-foreground">E-invoice JSON</h2>
            <p className="text-[12px] text-muted-foreground truncate">Invoice {invoice.invoiceNumber}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg transition-colors" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {loadError ? (
            <MessageList title="Could not check this invoice" messages={[loadError]} tone="error" />
          ) : !result ? (
            <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              Checking the invoice…
            </div>
          ) : (
            <>
              <MessageList title="Fix these first" messages={result.errors} tone="error" />
              <MessageList title="Please check" messages={result.warnings} tone="warning" />
              {result.payload && (
                <p className="text-[13px] text-muted-foreground">
                  This file is not an e-invoice yet. Upload it on the government e-invoice portal to get the IRN and QR code.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-violet-100 dark:border-violet-400/15">
          <button
            onClick={onClose}
            className="h-10 px-5 rounded-full text-[13px] font-medium text-foreground border border-violet-200 dark:border-violet-400/25 bg-card hover:bg-violet-50 dark:hover:bg-violet-500/10 transition-colors"
          >
            Close
          </button>
          <button
            onClick={download}
            disabled={!result?.payload}
            className="h-10 px-5 rounded-full text-[13px] font-semibold text-white bg-violet-500 hover:bg-violet-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Download JSON
          </button>
        </div>
      </div>
    </div>
  );
}
