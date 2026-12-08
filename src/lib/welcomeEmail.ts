import { supabase } from './supabase';

// Asks the server to send the new-owner welcome email (send-welcome-email).
//
// Safe to call on every sign-in: the server decides from the caller's own
// session whether a welcome is due (new account, not mailed yet) and never
// mails twice. This side just avoids repeating the request once the server
// has given a final answer for this account on this device.

const doneKey = (userId: string) => `welcome-email-done:${userId}`;

export function requestWelcomeEmail(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    if (localStorage.getItem(doneKey(userId))) return;
  } catch {
    // storage unavailable — just ask; the server is idempotent
  }

  // Fire and forget: a welcome email must never slow down or break sign-in.
  void supabase.functions
    .invoke<{ success?: boolean; sent?: boolean; skipped?: boolean; retry?: boolean }>('send-welcome-email', { body: {} })
    .then(({ data }) => {
      if (data?.sent || data?.skipped) {
        try {
          localStorage.setItem(doneKey(userId), '1');
        } catch {
          // ignore
        }
      }
    })
    .catch(() => undefined);
}
