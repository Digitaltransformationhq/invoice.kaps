import { ReactNode, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';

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

// ---------------------------------------------------------------------------
// Look: the app's own design language (violet-tinted surfaces, uppercase
// eyebrows, gradient icon tiles), so the admin panel feels like the product.
// ---------------------------------------------------------------------------

export type Tone = 'default' | 'danger' | 'warning' | 'success';

const SURFACE_BORDER: Record<Tone, string> = {
  default: 'border-violet-200/80 dark:border-violet-400/20',
  danger: 'border-red-300 dark:border-red-500/40 ring-1 ring-red-500/10',
  warning: 'border-amber-300 dark:border-amber-500/40 ring-1 ring-amber-500/10',
  success: 'border-emerald-300 dark:border-emerald-500/40',
};

/** The card surface used everywhere in the admin panel. */
export const surface = (tone: Tone = 'default') =>
  `bg-card border ${SURFACE_BORDER[tone]} rounded-xl shadow-[0_1px_2px_rgba(139,92,246,0.06)]`;

/** Table header row, styled like the app's tables. */
export const tableHeadClass =
  'bg-violet-100/70 dark:bg-violet-500/15 text-[10.5px] font-semibold tracking-wider uppercase text-violet-700 dark:text-violet-300';

export function Card({
  title, subtitle, icon, actions, children, className = '', tone = 'default', flush = false,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  tone?: Tone;
  /** No inner padding (for lists and tables that run edge to edge). */
  flush?: boolean;
}) {
  return (
    <section className={`${surface(tone)} ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-violet-100 dark:border-violet-400/10">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && <IconTile tone={tone === 'default' ? 'violet' : tone === 'danger' ? 'red' : tone === 'warning' ? 'amber' : 'green'} size="sm">{icon}</IconTile>}
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold tracking-tight text-foreground">{title}</h2>
              {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

type IconTone = 'violet' | 'sky' | 'amber' | 'red' | 'green' | 'slate';

const ICON_TILE: Record<IconTone, string> = {
  violet: 'bg-gradient-to-br from-violet-500/15 to-violet-700/5 text-violet-600 dark:text-violet-300 ring-violet-500/20',
  sky: 'bg-gradient-to-br from-sky-500/15 to-sky-700/5 text-sky-600 dark:text-sky-300 ring-sky-500/20',
  amber: 'bg-gradient-to-br from-amber-500/15 to-amber-700/5 text-amber-600 dark:text-amber-300 ring-amber-500/20',
  red: 'bg-gradient-to-br from-red-500/15 to-red-700/5 text-red-600 dark:text-red-300 ring-red-500/20',
  green: 'bg-gradient-to-br from-emerald-500/15 to-emerald-700/5 text-emerald-600 dark:text-emerald-300 ring-emerald-500/20',
  slate: 'bg-gradient-to-br from-slate-500/15 to-slate-700/5 text-slate-600 dark:text-slate-300 ring-slate-500/20',
};

/** The small gradient square an icon sits in, as on the app's dashboard. */
export function IconTile({ tone = 'violet', size = 'md', children }: { tone?: IconTone; size?: 'sm' | 'md' | 'lg'; children: ReactNode }) {
  const box = size === 'sm' ? 'h-7 w-7 [&>svg]:w-3.5 [&>svg]:h-3.5' : size === 'lg' ? 'h-11 w-11 [&>svg]:w-5 [&>svg]:h-5' : 'h-9 w-9 [&>svg]:w-4 [&>svg]:h-4';
  return <span className={`${box} flex-shrink-0 rounded-lg ring-1 inline-flex items-center justify-center ${ICON_TILE[tone]}`}>{children}</span>;
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent/90 shadow-[0_6px_18px_-8px_rgba(139,92,246,0.7)]',
  secondary: 'bg-card border border-violet-200 dark:border-violet-400/25 text-foreground hover:bg-violet-50 hover:border-violet-300 dark:hover:bg-violet-500/10',
  danger: 'bg-red-600 text-white hover:bg-red-700 shadow-[0_6px_18px_-8px_rgba(220,38,38,0.6)]',
  ghost: 'text-foreground hover:bg-violet-50 dark:hover:bg-violet-500/10',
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
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
  red: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30',
  amber: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
  gray: 'bg-muted text-muted-foreground border-border',
  violet: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/30',
  blue: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
};

export function Badge({ tone = 'gray', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${BADGE_STYLES[tone]}`}>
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
    <div className="border border-red-200 bg-red-50 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200 rounded-xl px-4 py-3 text-sm flex items-start justify-between gap-3">
      <span className="flex items-start gap-2 whitespace-pre-line"><AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /> {message}</span>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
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
  'w-full h-9 px-3 border border-violet-200 dark:border-violet-400/25 bg-input-background rounded-lg text-[13px] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-500/60 transition';

/** Dropdowns: the app's own chevron, tucked inside like everywhere else (kaps-compact-select). */
export const selectClass = `${inputClass} kaps-compact-select`;

export function Modal({ title, onClose, children, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] flex items-start sm:items-center justify-center bg-[#0b0b22]/55 backdrop-blur-[2px] p-3 overflow-y-auto" onMouseDown={onClose}>
      <div
        className={`bg-card border border-violet-200 dark:border-violet-400/25 rounded-2xl shadow-[0_24px_64px_-16px_rgba(31,27,71,0.45)] w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[92vh] flex flex-col`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-violet-100 dark:border-violet-400/10">
          <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-violet-50 dark:hover:bg-violet-500/10" aria-label="Close">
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

export function StatTile({
  label, value, hint, icon, tone = 'violet',
}: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: IconTone }) {
  return (
    <div className={`${surface()} px-4 py-4 hover:shadow-[0_8px_24px_-8px_rgba(139,92,246,0.25)] hover:border-violet-300 dark:hover:border-violet-400/40 transition-all`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
        {icon && <IconTile tone={tone} size="sm">{icon}</IconTile>}
      </div>
      <div className="mt-1.5 text-[26px] leading-tight font-semibold tracking-tight tabular-nums text-foreground">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/**
 * Page title, as on the app's own pages: a small violet section label
 * (eyebrow) above a large title, with the page's actions on the right.
 */
export function PageHeader({
  title, subtitle, actions, eyebrow,
}: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6">
      <div className="min-w-0">
        {eyebrow && <div className="text-[11px] uppercase tracking-[0.16em] font-semibold text-accent/80">{eyebrow}</div>}
        <h1 className="mt-1 text-2xl sm:text-[26px] font-semibold tracking-tight text-foreground">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A friendly empty state: an icon, one line, and what to do next. */
export function EmptyState({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 py-10 px-4">
      <IconTile tone="violet" size="lg">{icon}</IconTile>
      <div className="text-sm font-semibold mt-1">{title}</div>
      {children && <div className="text-xs text-muted-foreground max-w-sm">{children}</div>}
    </div>
  );
}
