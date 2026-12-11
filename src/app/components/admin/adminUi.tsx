import { ReactNode, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';

/**
 * Keeps a page live: calls `callback` every `ms` while the tab is visible, and
 * straight away when the admin comes back to the tab or window. The callback
 * should update data quietly (no spinner), so nothing flickers.
 */
export function useLiveRefresh(callback: () => unknown, ms = 15_000, enabled = true) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      last = Date.now();
      saved.current();
    };
    // Coming back to the tab: refresh unless we just did.
    const onReturn = () => Date.now() - last > 3_000 && tick();
    const timer = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [ms, enabled]);
}

export function LiveDot({ on = true }: { on?: boolean }) {
  return (
    <span className="relative inline-flex w-2 h-2">
      {on && <span className="absolute inset-0 rounded-full bg-emerald-500 animate-ping opacity-60" />}
      <span className={`relative inline-flex w-2 h-2 rounded-full ${on ? 'bg-emerald-500' : 'bg-slate-400'}`} />
    </span>
  );
}

/** Shown where the Refresh button used to be: the page updates by itself. */
export function LiveTag() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title="This page updates by itself">
      <LiveDot /> Live
    </span>
  );
}

export const inr = (value: number | string | null | undefined) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export const num = (value: number | string | null | undefined) => Number(value || 0).toLocaleString('en-IN');

export function fmtDate(value?: string | null, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return withTime
    ? date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function timeAgo(value?: string | null) {
  if (!value) return 'never';
  const diff = Date.now() - new Date(value).getTime();
  if (Number.isNaN(diff)) return '—';
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 60) return `${days} d ago`;
  return fmtDate(value);
}

export function humanize(column: string) {
  return column
    .replace(/_/g, ' ')
    .replace(/\bgstin\b/i, 'GSTIN')
    .replace(/\bupi\b/i, 'UPI')
    .replace(/\bhsn\b/i, 'HSN')
    .replace(/\bpan\b/i, 'PAN')
    .replace(/\bifsc\b/i, 'IFSC')
    .replace(/\bgst\b/i, 'GST')
    .replace(/\bid\b/i, 'ID')
    .replace(/^./, (c) => c.toUpperCase());
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`bg-card border border-border rounded-xl ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent/90',
  secondary: 'bg-background border border-border text-foreground hover:bg-muted',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  ghost: 'text-foreground hover:bg-muted',
};

export function Button({
  children, onClick, variant = 'secondary', busy = false, disabled = false, type = 'button', className = '', title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  busy?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  title?: string;
}) {
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg text-[13px] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${BUTTON_STYLES[variant]} ${className}`}
    >
      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
}

type BadgeTone = 'green' | 'red' | 'amber' | 'gray' | 'violet' | 'blue';

const BADGE_STYLES: Record<BadgeTone, string> = {
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  gray: 'bg-muted text-muted-foreground border-border',
  violet: 'bg-violet-50 text-violet-700 border-violet-200',
  blue: 'bg-sky-50 text-sky-700 border-sky-200',
};

export function Badge({ tone = 'gray', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${BADGE_STYLES[tone]}`}>
      {children}
    </span>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <Loader2 className="w-4 h-4 animate-spin" /> {label}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm flex items-start justify-between gap-3">
      <span className="whitespace-pre-line">{message}</span>
      {onRetry && <Button onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-slate-300'}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

export const inputClass =
  'w-full h-9 px-3 border border-input bg-input-background rounded-lg text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40';

/** Dropdowns: the app's own chevron, tucked inside like everywhere else (kaps-compact-select). */
export const selectClass = `${inputClass} kaps-compact-select`;

export function Modal({ title, onClose, children, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] flex items-start sm:items-center justify-center bg-black/50 p-3 overflow-y-auto" onMouseDown={onClose}>
      <div
        className={`bg-card border border-border rounded-xl shadow-xl w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[92vh] flex flex-col`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-muted" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

/**
 * Confirmation for destructive actions. With `typeToConfirm`, the button stays
 * disabled until that exact text is typed.
 */
export function ConfirmDialog({
  title, message, confirmLabel = 'Confirm', danger = true, typeToConfirm, withNote = false, onConfirm, onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  typeToConfirm?: string;
  withNote?: boolean;
  onConfirm: (input: { typed: string; note: string }) => Promise<void> | void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !typeToConfirm || typed.trim() === typeToConfirm.trim();

  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="text-muted-foreground">{message}</div>
        {typeToConfirm && (
          <label className="block">
            <span className="block text-xs text-muted-foreground mb-1">
              Type <strong className="text-foreground">{typeToConfirm}</strong> to confirm
            </span>
            <input className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </label>
        )}
        {withNote && (
          <label className="block">
            <span className="block text-xs text-muted-foreground mb-1">Reason (saved in the audit log)</span>
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            busy={busy}
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm({ typed, note });
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function StatTile({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-xl px-4 py-3.5">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div>
        <h1 className="text-xl font-semibold text-foreground">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
