import { useEffect, useState } from 'react';
import { supabase } from './supabase';

/**
 * Platform-wide switches set from the admin panel (/admin → Features).
 *
 * Keys are the module permission names the app already uses (quotations,
 * delivery-challans, …). A key that is missing means ON, so the app keeps
 * working exactly as before if supabase_admin_panel.sql has not been run.
 */
export type FeatureFlags = Record<string, boolean>;

const FLAGS_CACHE_KEY = 'kaps-feature-flags';
const FLAGS_EVENT = 'kaps-feature-flags-updated';

function readCachedFlags(companyId?: string): FeatureFlags {
  try {
    const cached = JSON.parse(localStorage.getItem(FLAGS_CACHE_KEY) || 'null');
    if (cached && cached.companyId === (companyId || null)) {
      return cached.flags || {};
    }
  } catch {
    /* ignore */
  }
  return {};
}

export function isFeatureOn(flags: FeatureFlags, key?: string): boolean {
  if (!key) return true;
  return flags[key] !== false;
}

export function useFeatureFlags(companyId?: string): FeatureFlags {
  const [flags, setFlags] = useState<FeatureFlags>(() => readCachedFlags(companyId));

  useEffect(() => {
    let cancelled = false;
    setFlags(readCachedFlags(companyId));

    const load = async () => {
      try {
        const { data, error } = await supabase.rpc('get_feature_flags', { p_company_id: companyId || null });
        if (error || !data || typeof data !== 'object' || cancelled) return;
        setFlags(data as FeatureFlags);
        localStorage.setItem(FLAGS_CACHE_KEY, JSON.stringify({ companyId: companyId || null, flags: data }));
        window.dispatchEvent(new Event(FLAGS_EVENT));
      } catch {
        /* flags are optional: keep the cached/default view */
      }
    };

    const onUpdated = () => setFlags(readCachedFlags(companyId));
    load();
    window.addEventListener(FLAGS_EVENT, onUpdated);
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      window.removeEventListener(FLAGS_EVENT, onUpdated);
      window.removeEventListener('focus', load);
    };
  }, [companyId]);

  return flags;
}

export interface Announcement {
  id: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'critical';
  link_url?: string | null;
  link_label?: string | null;
}

const DISMISSED_KEY = 'kaps-dismissed-announcements';

function readDismissed(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function useAnnouncements(companyId?: string) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc('get_active_announcements', { p_company_id: companyId || null });
        if (!error && Array.isArray(data) && !cancelled) {
          setAnnouncements(data as Announcement[]);
        }
      } catch {
        /* optional */
      }
    };
    load();
    const timer = window.setInterval(load, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [companyId]);

  const dismiss = (id: string) => {
    const next = [...dismissed.filter((d) => d !== id), id].slice(-100);
    setDismissed(next);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  };

  return {
    // Critical announcements cannot be dismissed.
    visible: announcements.filter((a) => a.level === 'critical' || !dismissed.includes(a.id)),
    dismiss,
  };
}
