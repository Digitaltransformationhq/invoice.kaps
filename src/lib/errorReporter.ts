/**
 * Sends the errors users actually hit to the admin panel (/admin → Live errors).
 *
 * Four kinds:
 *   crash   — an uncaught exception, rejected promise, or a React render crash
 *   api     — a request to Supabase that came back with an error status
 *   network — a request that never reached the server
 *   shown   — an error toast the user saw ("Could not save invoice: …")
 *
 * Every report carries the page, a short trail of what the user did just before
 * (pages visited, buttons pressed), the platform and the build, so an error can
 * be reproduced without asking the user. Nothing here may ever throw into the
 * app: reporting is best-effort and silent.
 */

export type ErrorKind = 'crash' | 'api' | 'shown' | 'network';

interface ErrorEvent {
  kind: ErrorKind;
  message: string;
  detail?: string;
  request?: string;
  http_status?: number;
}

declare const __APP_BUILD__: string | undefined;

const MAX_PER_WINDOW = 40;
const WINDOW_MS = 10 * 60 * 1000;
const DEDUPE_MS = 30 * 1000;
const MAX_CRUMBS = 12;

const sentAt = new Map<string, number>();
const recentSends: number[] = [];
const crumbs: Array<{ t: string; at: string }> = [];
let installed = false;

function isAdminPage() {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');
}

function crumb(text: string) {
  crumbs.push({ t: text.slice(0, 80), at: new Date().toISOString().slice(11, 19) });
  if (crumbs.length > MAX_CRUMBS) crumbs.shift();
}

function platform(): string {
  try {
    const cap = (window as any).Capacitor;
    if (cap?.getPlatform) return cap.getPlatform();
    if (window.matchMedia?.('(display-mode: standalone)').matches) return 'pwa';
  } catch {
    /* ignore */
  }
  return /Mobi|Android/i.test(navigator.userAgent) ? 'mobile-web' : 'web';
}

function storedUser(): { id?: string; role?: string } {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}') || {};
  } catch {
    return {};
  }
}

function describe(value: unknown): { message: string; detail?: string } {
  if (value instanceof Error) return { message: value.message || value.name, detail: value.stack };
  if (typeof value === 'string') return { message: value };
  try {
    return { message: JSON.stringify(value).slice(0, 500) };
  } catch {
    return { message: String(value) };
  }
}

export function reportError(event: ErrorEvent) {
  try {
    if (typeof window === 'undefined' || isAdminPage()) return;
    const message = String(event.message || '').trim();
    if (!message) return;

    const key = `${event.kind}|${message}|${event.request || ''}`;
    const now = Date.now();
    if (now - (sentAt.get(key) || 0) < DEDUPE_MS) return;
    while (recentSends.length && now - recentSends[0] > WINDOW_MS) recentSends.shift();
    if (recentSends.length >= MAX_PER_WINDOW) return;
    sentAt.set(key, now);
    recentSends.push(now);

    const user = storedUser();
    const payload = {
      kind: event.kind,
      message: message.slice(0, 1000),
      detail: event.detail?.slice(0, 8000),
      request: event.request?.slice(0, 300),
      http_status: event.http_status,
      page: window.location.pathname + window.location.search.slice(0, 100),
      auditor_id: user.role === 'auditor' ? user.id : undefined,
      platform: platform(),
      user_agent: navigator.userAgent,
      app_build: typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : undefined,
      breadcrumbs: crumbs.slice(),
    };

    // Imported lazily: supabase.ts reports failed requests through this file.
    import('./supabase')
      .then(({ supabase }) => supabase.rpc('log_client_error', { p_event: payload }))
      .catch(() => {
        /* best-effort */
      });
  } catch {
    /* never let reporting break the app */
  }
}

/** Requests whose failure is expected and says nothing about a bug. */
function isNoise(url: string, status: number) {
  if (url.includes('log_client_error')) return true;
  if (url.includes('/auth/v1/') && status < 500) return true; // wrong password, expired refresh token…
  if (status === 406) return true; // .single() with no row
  return false;
}

/** Called by the Supabase client's fetch wrapper for every response. */
export function reportFailedResponse(url: string, method: string, response: Response) {
  try {
    if (response.ok || isNoise(url, response.status) || isAdminPage()) return;
    const path = (() => {
      try {
        const u = new URL(url);
        return u.pathname.replace(/^\/api\/sb/, '') + (u.search ? '?' + u.search.slice(1, 120) : '');
      } catch {
        return url.slice(0, 200);
      }
    })();
    response
      .clone()
      .text()
      .then((body) => {
        let message = `${method} ${path.split('?')[0]} failed (${response.status})`;
        try {
          const parsed = JSON.parse(body);
          const reason = parsed?.message || parsed?.error || parsed?.msg;
          if (reason) message = `${reason} (${response.status})`;
        } catch {
          /* not JSON */
        }
        reportError({ kind: 'api', message, detail: body.slice(0, 2000), request: `${method} ${path}`, http_status: response.status });
      })
      .catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export function reportNetworkFailure(url: string, method: string, error: unknown) {
  if (url.includes('log_client_error')) return;
  const { message } = describe(error);
  let path = url;
  try {
    path = new URL(url).pathname.replace(/^\/api\/sb/, '');
  } catch {
    /* keep url */
  }
  reportError({ kind: 'network', message: `${message} — ${method} ${path}`, request: `${method} ${path}` });
}

/** Installs the global listeners. Call once, as early as possible. */
export function installErrorReporter() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event) => {
    const { message, detail } = describe(event.error || event.message);
    reportError({ kind: 'crash', message, detail: detail || `${event.filename}:${event.lineno}:${event.colno}` });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const { message, detail } = describe(event.reason);
    reportError({ kind: 'crash', message: `Unhandled: ${message}`, detail });
  });

  // Trail: pages visited and buttons pressed.
  crumb(`open ${window.location.pathname}`);
  const wrap = (name: 'pushState' | 'replaceState') => {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
      const result = original.apply(this, args);
      crumb(`page ${window.location.pathname}`);
      return result;
    } as History['pushState'];
  };
  wrap('pushState');
  window.addEventListener('popstate', () => crumb(`back ${window.location.pathname}`));
  document.addEventListener(
    'click',
    (event) => {
      const target = (event.target as HTMLElement | null)?.closest('button, a, [role="button"], [role="menuitem"]') as HTMLElement | null;
      if (!target) return;
      const label = (target.getAttribute('aria-label') || target.textContent || target.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      if (label) crumb(`click "${label.slice(0, 40)}"`);
    },
    true,
  );

  // Error toasts: what the user was actually told went wrong.
  import('sonner')
    .then(({ toast }) => {
      const original = toast.error;
      if ((original as any).__reported) return;
      const patched = ((message: unknown, options?: { description?: unknown }) => {
        const text = typeof message === 'string' ? message : typeof options?.description === 'string' ? options.description : '';
        if (text) reportError({ kind: 'shown', message: text });
        return original(message as any, options as any);
      }) as typeof toast.error;
      (patched as any).__reported = true;
      toast.error = patched;
    })
    .catch(() => undefined);
}
