import { useCallback, useEffect, useMemo, useState } from 'react';
import { Layers, RotateCcw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '../../../lib/adminSupabase';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, PageHeader, Spinner, Toggle, fmtDate, humanize, inputClass, num, selectClass } from './adminUi';
import type { AdminUserRow } from './AdminUsers';
import { choicesFor } from './AdminData';
import { AppSelect } from '../common/AppSelect';
import type { AuditRow } from './AdminAuditLog';

interface Column { column_name: string; data_type: string; is_nullable: boolean; column_default: string | null }

const NUMERIC = /int|numeric|double|real|decimal/;

function inputKind(column?: Column): 'boolean' | 'number' | 'json' | 'textarea' | 'date' | 'text' {
  if (!column) return 'text';
  if (column.data_type === 'boolean') return 'boolean';
  if (NUMERIC.test(column.data_type)) return 'number';
  if (column.data_type.startsWith('json')) return 'json';
  if (column.data_type === 'date') return 'date';
  if (/terms|notes|declaration|message|address/.test(column.column_name)) return 'textarea';
  return 'text';
}


export function AdminBulk() {
  const [columns, setColumns] = useState<Column[]>([]);
  const [companies, setCompanies] = useState<AdminUserRow[]>([]);
  const [column, setColumn] = useState('');
  const [value, setValue] = useState<any>('');
  const [setNull, setSetNull] = useState(false);
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<{ total: number; already: number; will_change: number; current_values: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<AuditRow[]>([]);
  const [undoing, setUndoing] = useState<AuditRow | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await adminApi<{ entries: AuditRow[] }>('audit_log', { action: 'bulk_update', limit: 20 })).entries);
    } catch {
      /* optional */
    }
  }, []);

  useEffect(() => {
    Promise.all([
      adminApi<{ columns: Column[] }>('table_columns'),
      adminApi<{ users: AdminUserRow[] }>('list_users'),
    ])
      .then(([cols, users]) => {
        setColumns(cols.columns);
        setCompanies(users.users.sort((a, b) => a.company_name.localeCompare(b.company_name)));
      })
      .catch((err) => setError(/admin_table_columns|does not exist|schema cache/i.test(err?.message || '')
        ? 'Bulk changes need supabase/sql/supabase_error_monitoring.sql. Run it in the Supabase SQL Editor.'
        : err?.message || 'Could not load'));
    loadHistory();
  }, [loadHistory]);

  const col = columns.find((c) => c.column_name === column);
  const kind = inputKind(col);
  // Settings that are a choice in the app (taxpayer type, invoice format, GST
  // rate…) are picked from the same list here.
  const choice = column ? choicesFor('company_settings', column) : undefined;

  useEffect(() => {
    setPreview(null);
  }, [column, value, setNull, scope, selected]);

  useEffect(() => {
    setValue(kind === 'boolean' ? true : '');
    setSetNull(false);
  }, [column, kind]);

  const typedValue = (): { ok: boolean; value?: any; error?: string } => {
    if (setNull) return { ok: true, value: null };
    if (kind === 'boolean') return { ok: true, value: Boolean(value) };
    if (kind === 'number') {
      if (value === '' || Number.isNaN(Number(value))) return { ok: false, error: 'Enter a number' };
      return { ok: true, value: Number(value) };
    }
    if (kind === 'json') {
      try {
        return { ok: true, value: JSON.parse(value || 'null') };
      } catch {
        return { ok: false, error: 'Not valid JSON' };
      }
    }
    return { ok: true, value: String(value) };
  };

  const params = () => {
    const typed = typedValue();
    if (!typed.ok) throw new Error(typed.error);
    return {
      column,
      value: typed.value,
      company_ids: scope === 'selected' ? Array.from(selected) : null,
    };
  };

  const runPreview = async () => {
    setBusy('preview');
    try {
      setPreview(await adminApi('bulk_preview', params()));
    } catch (err: any) {
      toast.error(err?.message || 'Preview failed');
    } finally {
      setBusy('');
    }
  };

  const apply = async () => {
    setBusy('apply');
    try {
      const result = await adminApi<{ changed: number }>('bulk_apply', { ...params(), note: note || undefined });
      toast.success(`Changed ${num(result.changed)} compan${result.changed === 1 ? 'y' : 'ies'}`);
      setConfirming(false);
      setPreview(null);
      loadHistory();
    } catch (err: any) {
      toast.error(err?.message || 'Bulk change failed');
    } finally {
      setBusy('');
    }
  };

  const visibleCompanies = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return companies.filter((c) => !q || [c.company_name, c.email, c.gstin, c.city].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [companies, filter]);

  const ready = column && (scope === 'all' || selected.size > 0) && typedValue().ok && (!choice || setNull || value !== '');

  return (
    <>
      <PageHeader eyebrow="Control" title="Bulk changes" subtitle="Change one invoice setting for every company at once, or for the ones you pick. Every change can be undone." />
      {error && <ErrorBox message={error} />}
      {!error && !columns.length ? <Spinner /> : null}
      {columns.length > 0 && (
        <div className="grid xl:grid-cols-[1.2fr_1fr] gap-4 items-start">
          <Card title={<span className="inline-flex items-center gap-2"><Layers className="w-4 h-4" /> New bulk change</span>}>
            <div className="space-y-4 text-sm">
              <label className="block">
                <span className="block text-xs text-muted-foreground mb-1">1. Setting to change</span>
                <select className={selectClass} value={column} onChange={(e) => setColumn(e.target.value)}>
                  <option value="">Choose a setting…</option>
                  {columns.map((c) => <option key={c.column_name} value={c.column_name}>{humanize(c.column_name)}</option>)}
                </select>
              </label>

              {column && (
                <div>
                  <span className="block text-xs text-muted-foreground mb-1">2. New value</span>
                  {choice ? (
                    <AppSelect
                      value={String(value)}
                      onChange={setValue}
                      options={choice.options}
                      placeholder="Choose…"
                      disabled={setNull}
                      className={inputClass}
                    />
                  ) : kind === 'boolean' ? (
                    <div className="flex items-center gap-2"><Toggle checked={Boolean(value)} onChange={setValue} disabled={setNull} /> {value ? 'On' : 'Off'}</div>
                  ) : kind === 'textarea' || kind === 'json' ? (
                    <textarea className={`${inputClass} h-28 py-2 ${kind === 'json' ? 'font-mono text-xs' : ''}`} value={value} disabled={setNull} onChange={(e) => setValue(e.target.value)} />
                  ) : (
                    <input className={inputClass} type={kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'} step="any" value={value} disabled={setNull} onChange={(e) => setValue(e.target.value)} />
                  )}
                  {col?.is_nullable && (
                    <label className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                      <input type="checkbox" checked={setNull} onChange={(e) => setSetNull(e.target.checked)} /> Clear the value (empty) instead
                    </label>
                  )}
                </div>
              )}

              <div>
                <span className="block text-xs text-muted-foreground mb-1">3. Which companies</span>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2"><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Everyone ({num(companies.length)})</label>
                  <label className="flex items-center gap-2"><input type="radio" checked={scope === 'selected'} onChange={() => setScope('selected')} /> Only selected ({num(selected.size)})</label>
                </div>
                {scope === 'selected' && (
                  <div className="mt-2 border border-border rounded-lg">
                    <div className="flex items-center gap-2 p-2 border-b border-border">
                      <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                        <input className={`${inputClass} pl-9`} placeholder="Filter companies…" value={filter} onChange={(e) => setFilter(e.target.value)} />
                      </div>
                      <Button className="h-8" onClick={() => setSelected(new Set([...selected, ...visibleCompanies.map((c) => c.company_id)]))}>Select shown</Button>
                      <Button className="h-8" onClick={() => setSelected(new Set())}>Clear</Button>
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-border">
                      {visibleCompanies.map((c) => (
                        <label key={c.company_id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/40 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selected.has(c.company_id)}
                            onChange={(e) => {
                              const next = new Set(selected);
                              if (e.target.checked) next.add(c.company_id); else next.delete(c.company_id);
                              setSelected(next);
                            }}
                          />
                          <span className="flex-1 min-w-0 truncate">{c.company_name}</span>
                          <span className="text-xs text-muted-foreground truncate">{c.email}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <input className={inputClass} placeholder="Reason (saved in the audit log, optional)" value={note} onChange={(e) => setNote(e.target.value)} />

              {preview && (
                <div className="border border-border rounded-lg p-3 bg-muted/30 space-y-1">
                  <div><strong>{num(preview.will_change)}</strong> of {num(preview.total)} companies will change. {num(preview.already)} already have this value.</div>
                  <div className="text-xs text-muted-foreground">
                    Current values: {Object.entries(preview.current_values).slice(0, 8).map(([v, n]) => `${v === 'null' ? 'empty' : v} × ${n}`).join(', ')}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button onClick={runPreview} busy={busy === 'preview'} disabled={!ready || Boolean(busy)}>Preview</Button>
                <Button
                  variant="primary"
                  disabled={!ready || Boolean(busy)}
                  onClick={async () => { if (!preview) await runPreview(); setConfirming(true); }}
                >
                  Apply
                </Button>
              </div>
            </div>
          </Card>

          <Card title="Recent bulk changes">
            {history.length ? (
              <div className="divide-y divide-border">
                {history.map((h) => (
                  <div key={h.id} className="py-2.5 text-sm flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium">{humanize(h.after_data?.column || h.target_id || '')} → <span className="font-mono text-xs">{JSON.stringify(h.after_data?.value)}</span></div>
                      <div className="text-xs text-muted-foreground">
                        {num(h.after_data?.changed)} companies · {h.after_data?.scope === 'selected' ? 'selected' : 'everyone'} · {fmtDate(h.created_at, true)}
                      </div>
                      {h.note && <div className="text-xs mt-0.5">Reason: {h.note}</div>}
                    </div>
                    <Button className="h-8" onClick={() => setUndoing(h)}><RotateCcw className="w-3.5 h-3.5" /> Undo</Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No bulk changes yet.</p>
            )}
            <p className="text-xs text-muted-foreground mt-3">
              <Badge>Tip</Badge> Turning a whole module on or off is on the Feature switches page. To send everyone a message, use Communication.
            </p>
          </Card>
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="Apply this bulk change?"
          message={<>Sets <strong>{humanize(column)}</strong> for <strong>{preview ? num(preview.will_change) : 'the matching'}</strong> companies straight away. You can undo it from Recent bulk changes.</>}
          confirmLabel="Apply now"
          danger={false}
          onConfirm={apply}
          onClose={() => setConfirming(false)}
        />
      )}

      {undoing && (
        <ConfirmDialog
          title="Undo this bulk change?"
          message="Puts back each company's previous value. Companies whose setting was changed again since then are left alone."
          confirmLabel="Undo"
          onConfirm={async () => {
            try {
              const result = await adminApi<{ restored: number; skipped: number }>('bulk_undo', { log_id: undoing.id });
              toast.success(`Restored ${num(result.restored)}${result.skipped ? `, skipped ${num(result.skipped)} changed since` : ''}`);
              setUndoing(null);
              loadHistory();
            } catch (err: any) {
              toast.error(err?.message || 'Undo failed');
            }
          }}
          onClose={() => setUndoing(null)}
        />
      )}
    </>
  );
}
