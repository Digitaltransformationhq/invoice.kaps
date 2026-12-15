import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Database, FileText, Lock, Search, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { GST_RATE_OPTIONS } from '../../../lib/gstRates';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, ConfirmDialog, ErrorBox, Modal, Spinner, Toggle, fmtDate, humanize, inputClass, inr, tableHeadClass, useLiveRefresh } from './adminUi';
import { AdminInvoiceView } from './AdminInvoiceView';
import { AppSelect } from '../common/AppSelect';
import { INVOICE_TEMPLATES } from '../../../lib/invoiceTemplates';
import { CHALLAN_PURPOSES } from '../../../lib/deliveryChallans';
import { INDIAN_STATES } from '../../../lib/indianStates';

// ---------------------------------------------------------------------------
// Table metadata (mirrors TABLES in supabase/functions/admin-api)
// ---------------------------------------------------------------------------

interface TableMeta {
  label: string;
  columns: string[];
  parent?: string;
  pk?: string;
  children?: Array<{ table: string; label: string }>;
  money?: string[];
}

export const TABLE_META: Record<string, TableMeta> = {
  invoices: {
    label: 'Invoices',
    columns: ['invoice_number', 'invoice_date', 'customer_name', 'total_amount', 'paid_amount', 'status'],
    money: ['total_amount', 'paid_amount'],
    children: [{ table: 'invoice_items', label: 'Line items' }],
  },
  quotations: {
    label: 'Quotations',
    columns: ['quotation_number', 'quotation_date', 'customer_name', 'total_amount', 'status'],
    money: ['total_amount'],
  },
  customers: { label: 'Customers', columns: ['name', 'customer_type', 'gstin', 'phone', 'email', 'city'] },
  items: { label: 'Items', columns: ['name', 'type', 'hsn', 'selling_price', 'gst_rate', 'unit'], money: ['selling_price'] },
  receipts: {
    label: 'Receipts',
    columns: ['receipt_number', 'receipt_date', 'amount', 'payment_mode', 'status'],
    money: ['amount'],
    children: [{ table: 'receipt_allocations', label: 'Allocated to invoices' }],
  },
  credit_notes: {
    label: 'Credit notes',
    columns: ['note_number', 'note_date', 'reason', 'total_amount', 'status'],
    money: ['total_amount'],
    children: [{ table: 'credit_note_items', label: 'Line items' }],
  },
  debit_notes: {
    label: 'Debit notes',
    columns: ['note_number', 'note_date', 'reason', 'total_amount', 'status'],
    money: ['total_amount'],
    children: [{ table: 'debit_note_items', label: 'Line items' }],
  },
  delivery_challans: {
    label: 'Delivery challans',
    columns: ['challan_number', 'challan_date', 'consignee_name', 'purpose', 'total_amount', 'status'],
    money: ['total_amount'],
    children: [{ table: 'delivery_challan_items', label: 'Line items' }],
  },
  payment_vouchers: { label: 'Payment vouchers', columns: ['voucher_number', 'voucher_date', 'payee', 'amount', 'status'], money: ['amount'] },
  auditors: {
    label: 'Auditors',
    columns: ['full_name', 'email', 'is_active', 'last_login'],
    children: [{ table: 'auditor_permissions', label: 'Permissions' }],
  },
  app_users: { label: 'Owner login rows', columns: ['full_name', 'email', 'role', 'is_active', 'last_login'] },
  invoice_items: { label: 'Invoice items', parent: 'invoice_id', columns: ['item_name', 'hsn', 'quantity', 'rate', 'gst_rate', 'total_amount'], money: ['rate', 'total_amount'] },
  credit_note_items: { label: 'Items', parent: 'credit_note_id', columns: ['item_name', 'hsn', 'quantity', 'rate', 'gst_rate', 'total_amount'], money: ['rate', 'total_amount'] },
  debit_note_items: { label: 'Items', parent: 'debit_note_id', columns: ['item_name', 'hsn', 'quantity', 'rate', 'gst_rate', 'total_amount'], money: ['rate', 'total_amount'] },
  delivery_challan_items: { label: 'Items', parent: 'delivery_challan_id', columns: ['item_name', 'hsn', 'quantity', 'rate', 'total_amount'], money: ['rate', 'total_amount'] },
  receipt_allocations: { label: 'Allocations', parent: 'receipt_id', columns: ['invoice_id', 'amount'], money: ['amount'] },
  auditor_permissions: { label: 'Permissions', parent: 'auditor_id', columns: ['permission_name', 'can_view', 'can_create', 'can_edit', 'can_delete'] },
  companies: { label: 'Company', columns: ['company_name', 'gstin'] },
  company_settings: { label: 'Settings', pk: 'company_id', columns: [] },
};

/** Tables shown as tabs in View as user / Data fixes, in sidebar order. */
export const BUSINESS_TABLES = [
  'invoices', 'quotations', 'customers', 'items', 'delivery_challans', 'credit_notes', 'debit_notes', 'receipts', 'auditors',
];

const LOCKED = new Set(['id', 'company_id', 'created_at', 'updated_at', 'owner_auth_user_id', 'auth_user_id', 'password_hash']);
const LONG_TEXT = /(terms|notes|address|description|remarks|reason|message|declaration)/i;
const IMAGE_COLUMN = /(logo|image|signature|stamp|qr)/i;

// ---------------------------------------------------------------------------
// Fields that are a choice in the app are a dropdown here too, with the same
// options and wording the user sees, so only values the app (and the
// database's checks) accept can be saved.
// ---------------------------------------------------------------------------

type Choice = { value: string; label: string };
type ChoiceSet = { options: Choice[]; allowEmpty?: boolean };

const plain = (values: Array<string | number>): Choice[] => values.map((v) => ({ value: String(v), label: String(v) }));
const GST_RATES: ChoiceSet = { options: GST_RATE_OPTIONS };
const STATES: ChoiceSet = { options: plain(INDIAN_STATES), allowEmpty: true };
const TEMPLATES: Choice[] = INVOICE_TEMPLATES.map((t) => ({ value: t.id, label: t.name }));
const UNITS: ChoiceSet = { options: plain(['Nos', 'Pcs', 'JOB', 'HRS', 'Hrs', 'Days', 'Kgs', 'MTR', 'Mtr', 'SQFT', 'BAG', 'Bags', 'BOX']), allowEmpty: true };
const PAYMENT_MODES: ChoiceSet = { options: plain(['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other']), allowEmpty: true };
const CUSTOMER_TYPES = plain(['B2B', 'B2C', 'SEZ', 'Export', 'Composition', 'Nil Rated', 'Exempt Supply']);
const NOTE_STATUS: ChoiceSet = { options: [{ value: 'draft', label: 'Draft' }, { value: 'issued', label: 'Issued' }, { value: 'cancelled', label: 'Cancelled' }] };

/** Keyed "table.column", or "*.column" for every table. */
const CHOICES: Record<string, ChoiceSet> = {
  'company_settings.taxpayer_type': {
    options: [
      { value: 'regular', label: 'Regular taxpayer' },
      { value: 'composition', label: 'Composition Scheme / Unregistered User' },
    ],
  },
  'company_settings.invoice_template': { options: TEMPLATES },
  'company_settings.default_gst_rate': GST_RATES,
  'company_settings.default_place_of_supply': STATES,
  'company_settings.currency': { options: [{ value: 'INR', label: 'INR (₹)' }] },
  'companies.bank_account_type': {
    options: [
      { value: 'Savings', label: 'Savings' },
      { value: 'Current', label: 'Current' },
      { value: 'Cash Credit', label: 'Cash Credit (CC)' },
      { value: 'Overdraft', label: 'Overdraft (OD)' },
    ],
    allowEmpty: true,
  },
  '*.state': STATES,
  '*.place_of_supply': STATES,
  '*.consignee_state': STATES,
  '*.gst_rate': GST_RATES,
  '*.unit': UNITS,
  'items.unit': { options: UNITS.options }, // required on items
  '*.payment_mode': PAYMENT_MODES,
  'customers.customer_type': { options: CUSTOMER_TYPES },
  'invoices.customer_type': { options: CUSTOMER_TYPES, allowEmpty: true },
  'invoices.invoice_template': { options: TEMPLATES, allowEmpty: true },
  'quotations.quotation_template': { options: TEMPLATES, allowEmpty: true },
  'items.type': { options: [{ value: 'product', label: 'Product' }, { value: 'service', label: 'Service' }] },
  'invoices.status': {
    options: ['draft', 'sent', 'pending', 'paid', 'overdue', 'cancelled'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
  },
  'quotations.status': {
    options: ['draft', 'created', 'sent', 'accepted', 'rejected', 'expired'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
  },
  'credit_notes.status': NOTE_STATUS,
  'debit_notes.status': NOTE_STATUS,
  'delivery_challans.status': NOTE_STATUS,
  'delivery_challans.purpose': { options: CHALLAN_PURPOSES.map((p) => ({ value: p.value, label: p.label })) },
  'delivery_challans.transport_mode': { options: plain(['Road', 'Rail', 'Air', 'Ship', 'Hand delivery']), allowEmpty: true },
  'receipts.status': { options: [{ value: 'cleared', label: 'Cleared' }, { value: 'pending', label: 'Pending' }] },
  'payment_vouchers.status': {
    options: ['pending', 'approved', 'paid', 'cancelled'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
  },
};

export function choicesFor(table: string, column: string): ChoiceSet | undefined {
  return CHOICES[`${table}.${column}`] || CHOICES[`*.${column}`];
}

type FieldKind = 'boolean' | 'number' | 'json' | 'image' | 'date' | 'textarea' | 'text';

function fieldKind(column: string, value: unknown): FieldKind {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (value !== null && typeof value === 'object') return 'json';
  if (IMAGE_COLUMN.test(column) && (value == null || String(value).startsWith('data:') || String(value).startsWith('http'))) return 'image';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
  if (/_date$|^valid_until$|^due_date$/.test(column)) return 'date';
  if (LONG_TEXT.test(column) || (typeof value === 'string' && value.length > 90)) return 'textarea';
  return 'text';
}

export function formatCell(table: string, column: string, value: unknown): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-muted-foreground">—</span>;
  if (typeof value === 'boolean') return value ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge>;
  if (TABLE_META[table]?.money?.includes(column)) return inr(value as number);
  if (column === 'status') return <Badge tone={value === 'paid' || value === 'accepted' || value === 'cleared' ? 'green' : value === 'cancelled' || value === 'rejected' ? 'red' : 'gray'}>{String(value)}</Badge>;
  if (/(_at|last_login)$/.test(column)) return fmtDate(String(value), true);
  if (/_date$/.test(column)) return fmtDate(String(value));
  if (typeof value === 'object') return <span className="font-mono text-xs">{JSON.stringify(value).slice(0, 60)}</span>;
  const text = String(value);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

// ---------------------------------------------------------------------------
// RecordEditor — every column of one row, typed inputs, saves only changes
// ---------------------------------------------------------------------------

function ImageField({ value, onChange, disabled }: { value: string | null; onChange: (v: string | null) => void; disabled: boolean }) {
  const pick = (file?: File) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      toast.error('Pick an image under 1.5 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onChange(String(reader.result));
    reader.readAsDataURL(file);
  };
  return (
    <div className="flex items-center gap-3">
      <div className="w-20 h-14 border border-border rounded bg-muted/40 flex items-center justify-center overflow-hidden">
        {value ? <img src={value} alt="" className="max-w-full max-h-full object-contain" /> : <span className="text-[11px] text-muted-foreground">None</span>}
      </div>
      {!disabled && (
        <>
          <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border text-xs cursor-pointer hover:bg-muted">
            <Upload className="w-3.5 h-3.5" /> Replace
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          {value && (
            <button type="button" onClick={() => onChange(null)} className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-border text-xs hover:bg-muted">
              <X className="w-3.5 h-3.5" /> Remove
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function RecordEditor({
  table, row, readOnly = false, onSaved, hide = [], title,
}: {
  table: string;
  row: Record<string, any>;
  readOnly?: boolean;
  onSaved?: (row: Record<string, any>) => void;
  hide?: string[];
  title?: ReactNode;
}) {
  const meta = TABLE_META[table];
  const pk = meta?.pk || 'id';
  const [draft, setDraft] = useState<Record<string, any>>(row);
  const [jsonText, setJsonText] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // The row is refreshed live. Take the new values, but keep any field the
  // admin has already changed and not saved yet.
  const previousRow = useRef(row);
  useEffect(() => {
    const before = previousRow.current;
    previousRow.current = row;
    if (before === row) return;
    if (before?.[pk] !== row[pk]) {
      setDraft(row);
      setJsonText({});
      return;
    }
    setDraft((current) => {
      const edited: Record<string, any> = {};
      for (const key of Object.keys(current)) if (current[key] !== before[key]) edited[key] = current[key];
      return { ...row, ...edited };
    });
  }, [row, pk]);

  const columns = useMemo(() => Object.keys(row).filter((c) => !hide.includes(c)), [row, hide]);
  const kinds = useMemo(() => Object.fromEntries(columns.map((c) => [c, fieldKind(c, row[c])])), [columns, row]);
  const isLocked = (column: string) => readOnly || LOCKED.has(column) || column === pk || column === meta?.parent;

  const changes = useMemo(() => {
    const out: Record<string, any> = {};
    for (const column of columns) {
      if (isLocked(column)) continue;
      if (kinds[column] === 'json' && column in jsonText) {
        try {
          const parsed = JSON.parse(jsonText[column]);
          if (JSON.stringify(parsed) !== JSON.stringify(row[column])) out[column] = parsed;
        } catch {
          out[column] = Symbol.for('invalid-json');
        }
        continue;
      }
      if (draft[column] !== row[column]) out[column] = draft[column];
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, jsonText, row, columns, kinds, readOnly]);

  const invalidJson = Object.values(changes).some((v) => v === Symbol.for('invalid-json'));
  const changedCount = Object.keys(changes).length;

  const set = (column: string, value: any) => setDraft((d) => ({ ...d, [column]: value }));

  const save = async () => {
    if (invalidJson) {
      toast.error('One of the JSON fields is not valid JSON');
      return;
    }
    setSaving(true);
    try {
      const result = await adminApi<{ row: Record<string, any> }>('update_record', { table, id: row[pk], patch: changes, note: note || undefined });
      toast.success(`Saved ${changedCount} change${changedCount === 1 ? '' : 's'}`);
      setNote('');
      const saved = result.row || { ...row, ...changes };
      // Saved: the stored values win, nothing is left as "edited".
      previousRow.current = saved;
      setDraft(saved);
      setJsonText({});
      onSaved?.(saved);
    } catch (err: any) {
      toast.error(err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const renderInput = (column: string) => {
    const kind = kinds[column];
    const locked = isLocked(column);
    const value = draft[column];

    if (kind === 'boolean') return <Toggle checked={Boolean(value)} onChange={(v) => set(column, v)} disabled={locked} />;

    const choice = choicesFor(table, column);
    if (choice) {
      const numeric = typeof row[column] === 'number';
      const current = value == null ? '' : String(value);
      const options: Choice[] = [
        ...(choice.allowEmpty ? [{ value: '', label: 'Not set' }] : []),
        ...choice.options,
      ];
      // A stored value the app's list doesn't have (old data) stays selectable,
      // so opening and saving never changes it by accident. Numbers compare as
      // numbers (12 and "12.00" are the same rate).
      const match = options.find((o) => o.value === current || (numeric && o.value !== '' && Number(o.value) === Number(current)));
      if (!match && current !== '') options.push({ value: current, label: `${current} (not in the app's list)` });
      return (
        <AppSelect
          value={match ? match.value : current}
          onChange={(v) => set(column, v === '' ? null : numeric ? Number(v) : v)}
          options={options}
          disabled={locked}
          className={`${inputClass} ${locked ? 'bg-muted/50 text-muted-foreground' : ''}`}
        />
      );
    }

    if (kind === 'image') return <ImageField value={value ?? null} onChange={(v) => set(column, v)} disabled={locked} />;
    if (kind === 'json') {
      return (
        <textarea
          className={`${inputClass} h-28 py-2 font-mono text-xs`}
          value={jsonText[column] ?? JSON.stringify(row[column], null, 2)}
          onChange={(e) => setJsonText((t) => ({ ...t, [column]: e.target.value }))}
          readOnly={locked}
        />
      );
    }
    if (kind === 'textarea') {
      return <textarea className={`${inputClass} h-20 py-2`} value={value ?? ''} onChange={(e) => set(column, e.target.value === '' && row[column] === null ? null : e.target.value)} readOnly={locked} />;
    }
    if (kind === 'number') {
      return (
        <input
          className={inputClass}
          type="number"
          step="any"
          value={value ?? ''}
          readOnly={locked}
          onChange={(e) => set(column, e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    }
    return (
      <input
        className={`${inputClass} ${locked ? 'bg-muted/50 text-muted-foreground' : ''}`}
        type={kind === 'date' ? 'date' : 'text'}
        value={value ?? ''}
        readOnly={locked}
        onChange={(e) => set(column, e.target.value === '' && row[column] === null ? null : e.target.value)}
      />
    );
  };

  return (
    <div className="space-y-4">
      {title && <div className="text-sm font-semibold">{title}</div>}
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-3">
        {columns.map((column) => (
          <label key={column} className={`block ${['json', 'textarea', 'image'].includes(kinds[column]) ? 'sm:col-span-2' : ''}`}>
            <span className="flex items-center gap-1 text-xs text-muted-foreground mb-1">
              {humanize(column)}
              {!readOnly && isLocked(column) && <Lock className="w-3 h-3" />}
              {column in changes && <span className="text-accent font-medium">· changed</span>}
            </span>
            {renderInput(column)}
          </label>
        ))}
      </div>
      {!readOnly && (
        <div className="sticky bottom-0 bg-card pt-3 border-t border-border flex flex-wrap items-center gap-2">
          <input className={`${inputClass} flex-1 min-w-[180px]`} placeholder="Reason for the change (audit log, optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button onClick={() => { setDraft(row); setJsonText({}); }} disabled={!changedCount || saving}>Undo</Button>
          <Button variant="primary" onClick={save} busy={saving} disabled={!changedCount}>
            Save {changedCount ? `(${changedCount})` : ''}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RecordTable — a paginated list of one table for a company (or parent row)
// ---------------------------------------------------------------------------

const PAGE = 25;

export function RecordTable({
  table, companyId, parentId, editable, compact = false,
}: {
  table: string;
  companyId?: string;
  parentId?: string;
  editable: boolean;
  compact?: boolean;
}) {
  const meta = TABLE_META[table];
  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Record<string, any> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Record<string, any> | null>(null);
  // Invoices open as the printed document, exactly as the user issued them.
  const [printed, setPrinted] = useState<string | null>(null);
  const isInvoice = table === 'invoices';

  const load = useCallback(async () => {
    try {
      const result = await adminApi<{ rows: Record<string, any>[]; total: number }>('list_records', {
        table, company_id: companyId, parent_id: parentId, limit: compact ? 200 : PAGE, offset, search: query,
      });
      setRows(result.rows);
      setTotal(result.total);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load records');
    } finally {
      setLoading(false);
    }
  }, [table, companyId, parentId, offset, query, compact]);

  // New table, page or search: show the spinner. Live updates stay quiet.
  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  useLiveRefresh(load, 20_000, !confirmDelete);

  useEffect(() => {
    setOffset(0);
    setSearch('');
    setQuery('');
  }, [table, companyId, parentId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setOffset(0);
      setQuery(search);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const closePrinted = useCallback(() => setPrinted(null), []);

  const columns = meta?.columns?.length ? meta.columns : Object.keys(rows[0] || {}).filter((c) => !LOCKED.has(c)).slice(0, 6);
  const pk = meta?.pk || 'id';

  const remove = async (row: Record<string, any>, note: string) => {
    try {
      await adminApi('delete_record', { table, id: row[pk], note: note || undefined });
      toast.success('Deleted');
      setConfirmDelete(null);
      setOpen(null);
      load();
    } catch (err: any) {
      toast.error(err?.message || 'Delete failed');
    }
  };

  return (
    <div className="space-y-3">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[16rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <input className={`${inputClass} pl-9`} placeholder={`Search ${meta?.label.toLowerCase() || table}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">{total ? `${offset + 1}–${Math.min(offset + PAGE, total)} of ${total}` : '0 records'}</span>
            <Button onClick={() => setOffset((o) => Math.max(0, o - PAGE))} disabled={offset === 0 || loading} className="h-8 px-2" title="Previous page"><ChevronLeft className="w-4 h-4" /></Button>
            <Button onClick={() => setOffset((o) => o + PAGE)} disabled={offset + PAGE >= total || loading} className="h-8 px-2" title="Next page"><ChevronRight className="w-4 h-4" /></Button>
          </div>
        </div>
      )}

      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !rows.length ? (
        <Spinner />
      ) : (
        <div className="border border-violet-200/80 dark:border-violet-400/20 rounded-xl overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className={tableHeadClass}>
              <tr>
                {columns.map((c) => <th key={c} className="px-3 py-2 text-left font-medium whitespace-nowrap">{humanize(c)}</th>)}
                <th className="px-3 py-2 w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row[pk]}
                  className="border-b border-violet-100 dark:border-violet-400/10 last:border-0 hover:bg-violet-50/70 dark:hover:bg-violet-500/[0.08] cursor-pointer transition-colors"
                  onClick={() => (isInvoice && !editable ? setPrinted(row.id) : setOpen(row))}
                >
                  {columns.map((c) => <td key={c} className="px-3 py-2 whitespace-nowrap">{formatCell(table, c, row[c])}</td>)}
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {isInvoice && !editable && (
                      <button
                        className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                        onClick={(e) => { e.stopPropagation(); setOpen(row); }}
                        title="Stored data"
                      >
                        <Database className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {editable && (
                      <button
                        className="p-1 rounded text-muted-foreground hover:text-red-600 hover:bg-red-50"
                        onClick={(e) => { e.stopPropagation(); setConfirmDelete(row); }}
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={columns.length + 1} className="px-3 py-8 text-center text-muted-foreground">Nothing here.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <Modal title={`${meta?.label || table}${editable ? ' · editing' : ' · read-only'}`} onClose={() => setOpen(null)} wide>
          <div className="space-y-6">
            {isInvoice && (
              <div className="flex justify-end -mt-1">
                <Button onClick={() => { const id = open.id; setOpen(null); setPrinted(id); }}>
                  <FileText className="w-3.5 h-3.5" /> View as printed
                </Button>
              </div>
            )}
            <RecordEditor
              table={table}
              row={open}
              readOnly={!editable}
              onSaved={(saved) => {
                setOpen(saved);
                setRows((list) => list.map((r) => (r[pk] === saved[pk] ? saved : r)));
              }}
            />
            {meta?.children?.map((child) => (
              <div key={child.table}>
                <div className="text-sm font-semibold mb-2">{child.label}</div>
                <RecordTable table={child.table} parentId={open.id} editable={editable} compact />
              </div>
            ))}
            {editable && (
              <div className="pt-2 border-t border-border flex justify-end">
                <Button variant="danger" onClick={() => setConfirmDelete(open)}><Trash2 className="w-3.5 h-3.5" /> Delete this record</Button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {printed && <AdminInvoiceView invoiceId={printed} onClose={closePrinted} />}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete record?"
          message={<>This permanently deletes this {meta?.label.toLowerCase().replace(/s$/, '') || 'record'}{meta?.children?.length ? ' and its line items' : ''}. The deleted data is kept in the audit log.</>}
          confirmLabel="Delete"
          withNote
          onConfirm={({ note }) => remove(confirmDelete, note)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// DataBrowser — tabs of business tables for one company
// ---------------------------------------------------------------------------

export function DataBrowser({ companyId, editable }: { companyId: string; editable: boolean }) {
  const [table, setTable] = useState(BUSINESS_TABLES[0]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {BUSINESS_TABLES.map((t) => (
          <button
            key={t}
            onClick={() => setTable(t)}
            className={`h-8 px-3 rounded-full text-xs border transition-colors ${table === t ? 'bg-primary text-white border-primary' : 'border-border hover:bg-muted'}`}
          >
            {TABLE_META[t].label}
          </button>
        ))}
      </div>
      <RecordTable key={table} table={table} companyId={companyId} editable={editable} />
    </div>
  );
}
