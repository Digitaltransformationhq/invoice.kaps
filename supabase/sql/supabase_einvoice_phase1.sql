-- ============================================================================
-- E-invoicing, phase 1 (JSON for manual upload to the e-invoice portal)
-- ----------------------------------------------------------------------------
--   * Adds the 'e-invoice' switch to the admin panel, OFF for everyone.
--     Turn it on for one company from /admin -> Users -> (company) -> features.
--   * Makes sure customers.pin_code exists. The app now reads and writes it,
--     so run this BEFORE deploying the matching app version.
--
-- Needs supabase_admin_panel.sql to have been run (it creates feature_flags).
-- Safe to run more than once: a switch already turned on is left alone.
-- ============================================================================

alter table public.customers add column if not exists pin_code text;

insert into public.feature_flags (feature_key, enabled, description)
values ('e-invoice', false, 'E-invoice JSON')
on conflict (feature_key) do nothing;

notify pgrst, 'reload schema';

select feature_key, enabled from public.feature_flags where feature_key = 'e-invoice';
