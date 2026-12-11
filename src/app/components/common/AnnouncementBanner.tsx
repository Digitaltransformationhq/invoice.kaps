import { Info, CircleCheck, TriangleAlert, OctagonAlert, X } from 'lucide-react';
import { useAnnouncements } from '../../../lib/platformConfig';

const STYLES = {
  info: { box: 'bg-violet-50 border-violet-200 text-violet-900', icon: Info },
  success: { box: 'bg-emerald-50 border-emerald-200 text-emerald-900', icon: CircleCheck },
  warning: { box: 'bg-amber-50 border-amber-200 text-amber-900', icon: TriangleAlert },
  critical: { box: 'bg-red-50 border-red-200 text-red-900', icon: OctagonAlert },
} as const;

/** Messages posted from the admin panel (/admin → Communication). */
export function AnnouncementBanner({ companyId }: { companyId?: string }) {
  const { visible, dismiss } = useAnnouncements(companyId);
  if (!visible.length) return null;

  return (
    <div className="space-y-2 mb-4">
      {visible.map((a) => {
        const style = STYLES[a.level] || STYLES.info;
        const Icon = style.icon;
        return (
          <div key={a.id} className={`flex items-start gap-3 border rounded-lg px-4 py-3 text-sm ${style.box}`}>
            <Icon className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <span className="whitespace-pre-line">{a.message}</span>
              {a.link_url && (
                <a
                  href={a.link_url}
                  target={a.link_url.startsWith('/') ? undefined : '_blank'}
                  rel="noreferrer"
                  className="ml-2 font-semibold underline underline-offset-2"
                >
                  {a.link_label || 'Learn more'}
                </a>
              )}
            </div>
            {a.level !== 'critical' && (
              <button
                onClick={() => dismiss(a.id)}
                className="p-0.5 rounded hover:bg-black/5 flex-shrink-0"
                aria-label="Dismiss announcement"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
