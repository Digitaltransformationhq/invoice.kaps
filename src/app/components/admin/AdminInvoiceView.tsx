import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { isWholeRupee } from '../../../lib/invoiceDocument';
import { storedInvoiceTemplateId } from '../../../lib/invoiceTemplates';
import { savedInterState } from '../../../lib/taxSplit';
import { InvoicePreview } from '../invoices/InvoicePreview';
import { Modal, Spinner } from './adminUi';

interface InvoiceDocumentResponse {
  invoice: any;
  company: Record<string, any> | null;
  taxpayer_type: string;
}

/**
 * The same mapping InvoiceList.mapInvoiceFromDatabase does for the user's own
 * preview, so the admin sees the invoice exactly as it was issued: its own
 * format, its own terms, the user's company details.
 */
function toPreviewProps(invoice: any) {
  const customer = Array.isArray(invoice.customers) ? invoice.customers[0] : invoice.customers;
  const items = [...(invoice.invoice_items || [])].sort(
    (a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at)),
  );
  const lineItems = items.map((item: any) => {
    const catalogItem = Array.isArray(item.items) ? item.items[0] : item.items;
    return {
      id: item.id,
      type: catalogItem?.type,
      item: item.item_name || '',
      description: item.description || '',
      hsn: item.hsn || '',
      qty: Number(item.quantity || 0),
      unit: item.unit || 'Nos',
      rate: Number(item.rate || 0),
      discount: Number(item.discount_percent || 0),
      gst: Number(item.gst_rate || 0),
      amount: Number(item.total_amount || 0),
    };
  });
  const hasProducts = lineItems.some((i: any) => i.type === 'product');
  const hasServices = lineItems.some((i: any) => i.type === 'service');
  const billType = hasProducts && hasServices ? 'goods+service' : hasProducts ? 'only goods' : hasServices ? 'only service' : invoice.bill_type || '';

  const customerDetails = customer
    ? {
        id: customer.id || '', companyName: customer.name || '', gstin: customer.gstin || '', contactName: customer.contact_name || '',
        email: customer.email || '', phone: customer.phone || '', city: customer.city || '', state: customer.state || '', address: customer.address || '',
      }
    : invoice.customer_name
      ? { id: '', companyName: invoice.customer_name, gstin: '', contactName: '', email: '', phone: '', city: '', state: '', address: '' }
      : null;

  return {
    lineItems,
    invoiceNumber: invoice.invoice_number,
    invoiceDate: invoice.invoice_date || '',
    dueDate: invoice.due_date || '',
    customer: customerDetails,
    customerType: invoice.customer_type || customer?.customer_type || '',
    billType,
    placeOfSupply: invoice.place_of_supply || '',
    isInterState: savedInterState(invoice),
    reverseCharge: Boolean(invoice.reverse_charge),
    poNumber: invoice.po_number || '',
    poDate: invoice.po_date || '',
    vehicleNo: invoice.vehicle_number || '',
    transportMode: invoice.transport_mode || '',
    remarks: invoice.remarks || '',
    terms: invoice.terms || '',
    templateId: storedInvoiceTemplateId(invoice.invoice_template),
    roundOff: isWholeRupee(Number(invoice.total_amount || 0)),
  };
}

export function AdminInvoiceView({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const [data, setData] = useState<InvoiceDocumentResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminApi<InvoiceDocumentResponse>('invoice_document', { id: invoiceId })
      .then((result) => !cancelled && setData(result))
      .catch((err) => {
        toast.error(err?.message || 'Could not load the invoice');
        onClose();
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId, onClose]);

  // Memoised: InvoicePreview re-applies this whenever its identity changes.
  const companyOverride = useMemo(() => {
    const c = data?.company;
    if (!c) return undefined;
    return {
      name: c.company_name || '',
      gstin: c.gstin || '-',
      state: c.state || '',
      email: c.email || '',
      phone: c.phone || '',
      address: c.address || '',
      city: c.city || '',
      pinCode: c.pin_code || '',
      pan: c.pan || '',
      bankName: c.bank_name || '',
      bankAccountNumber: c.bank_account_number || '',
      bankIfsc: c.bank_ifsc || '',
      bankBranch: c.bank_branch || '',
      bankAccountType: c.bank_account_type || '',
      upiId: c.upi_id || '',
      paymentQrImage: c.payment_qr_image || '',
      logo: c.company_logo || '',
      esignImage: c.esign_image || '',
      stampImage: c.stamp_image || '',
    };
  }, [data]);

  const props = useMemo(() => (data ? toPreviewProps(data.invoice) : null), [data]);

  if (!data || !props || !companyOverride) {
    return (
      <Modal title="Invoice" onClose={onClose}>
        <Spinner label="Loading invoice…" />
      </Modal>
    );
  }

  return (
    <InvoicePreview
      isOpen
      onClose={onClose}
      title={`Invoice ${data.invoice.invoice_number} · as the user sees it`}
      {...props}
      companyOverride={companyOverride}
      isCompositionOverride={data.taxpayer_type === 'composition'}
      allowSend={false}
    />
  );
}
