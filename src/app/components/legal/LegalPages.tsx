import type { ReactNode } from 'react';
import { BrandLockup } from '../brand/BrandLogo';
import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';

// Public pages Google Play links to: the privacy policy and the account-deletion
// instructions. Both must load without signing in, on the same domain the app uses.

/** Who runs the service, as named in the policy. Confirm before publishing. */
export const LEGAL_OPERATOR = 'Royalnut Solutions Pvt Ltd, India';
const EFFECTIVE_DATE = '16 December 2026';
const SITE = 'https://invoice.kapsca.in';

function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-white dark:bg-[#07071c] text-slate-800 dark:text-white/80">
      <header className="border-b border-slate-200 dark:border-white/[0.08]">
        <div className="max-w-3xl mx-auto px-5 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center" aria-label="GSTInvoice Pro home">
            <BrandLockup className="h-10 w-auto" />
          </Link>
          <Link to="/" className="inline-flex items-center gap-1.5 text-[13px] text-slate-600 dark:text-white/60 hover:text-slate-900 dark:hover:text-white">
            <ArrowLeft className="w-4 h-4" /> Home
          </Link>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-5 py-10 sm:py-14">
        <h1 className="text-[28px] sm:text-[34px] font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        <p className="mt-2 text-[13px] text-slate-500 dark:text-white/45">Effective {EFFECTIVE_DATE}</p>
        <div className="mt-8 space-y-8 text-[15px] leading-relaxed [&_h2]:text-[18px] [&_h2]:font-semibold [&_h2]:text-slate-900 dark:[&_h2]:text-white [&_h2]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_a]:text-violet-600 dark:[&_a]:text-violet-300 [&_a]:underline">
          {children}
        </div>
      </main>
      <footer className="border-t border-slate-200 dark:border-white/[0.08]">
        <div className="max-w-3xl mx-auto px-5 py-6 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-slate-500 dark:text-white/45">
          <Link to="/privacy">Privacy Policy</Link>
          <Link to="/delete-account">Delete your account</Link>
        </div>
      </footer>
    </div>
  );
}

export function PrivacyPolicy() {
  return (
    <LegalLayout title="Privacy Policy">
      <section>
        <p>
          GSTInvoice Pro (“we”, “us”) is GST billing software operated by {LEGAL_OPERATOR}. This policy
          explains what information the GSTInvoice Pro website ({SITE}) and the GSTInvoice Pro Android
          and iOS apps collect, why, and the choices you have. By using the service you agree to this policy.
        </p>
      </section>

      <section>
        <h2>1. Information we collect</h2>
        <p className="mb-2">We only collect what you enter or what is needed to run your account:</p>
        <ul>
          <li><strong>Account details</strong> — your name, email address and password (stored only as a secure hash by our authentication provider), and an optional 4-digit MPIN (stored hashed).</li>
          <li><strong>Business details</strong> — company name, GSTIN, PAN, address, phone, bank account and UPI details, payment QR code, logo, signature and stamp images that you add for your invoices.</li>
          <li><strong>Records you create</strong> — customers and their contact and GST details, items, invoices, quotations, delivery challans, credit and debit notes, receipts and payments.</li>
          <li><strong>Auditor access</strong> — names and email addresses of auditors or accountants you invite, and the permissions you give them.</li>
          <li><strong>Technical data</strong> — standard server logs (IP address, device and browser type, time of request) kept by our hosting providers for security and troubleshooting.</li>
          <li><strong>Error reports</strong> — when something goes wrong in the app, it automatically sends us the error message and technical details, the page you were on, your device, browser and app version, the last few pages you opened and buttons you pressed, and the account it happened on.</li>
        </ul>
        <p className="mt-3">
          We do not use advertising, ad identifiers or third-party analytics or tracking tools. The apps do not
          access your contacts, location, camera, microphone or SMS. Files you choose to upload or download
          (for example a logo or an exported PDF or Excel file) are accessed only when you pick them.
        </p>
      </section>

      <section>
        <h2>2. How we use it</h2>
        <ul>
          <li>To provide the service: create, store, print, download and share your documents and reports, including GSTR-1 reports.</li>
          <li>To sign you in, keep your session, reset your password and protect your account.</li>
          <li>To email invoices or documents to your customers when you ask us to, and to send account emails such as password resets, welcome messages and notices about the service.</li>
          <li>To find and fix errors, using the error reports described above.</li>
          <li>To answer your support requests and keep the service secure and working.</li>
        </ul>
        <p className="mt-3">We do not sell your information and we do not use it for advertising.</p>
      </section>

      <section>
        <h2>3. Who we share it with</h2>
        <p className="mb-2">We share data only with service providers that run the service for us, under their own security and privacy terms:</p>
        <ul>
          <li><strong>Supabase</strong> — database, authentication and error reports.</li>
          <li><strong>Vercel</strong> — website hosting.</li>
          <li><strong>Resend</strong> — sending emails.</li>
          <li><strong>Google Fonts</strong> — the fonts used in the app and website. Your device loads them from Google, which receives your IP address and browser details.</li>
        </ul>
        <p className="mt-3">
          Auditors you invite can see the parts of your company data you allow. Our own authorised staff can
          also access your account (see Security below). We may disclose information if
          required by law or by a lawful request from a government authority.
        </p>
      </section>

      <section>
        <h2>4. Security</h2>
        <p>
          All data is sent over encrypted HTTPS connections. Your company’s data can be accessed by your account,
          the auditors you authorise, and our authorised staff. Our staff can open your account and view, correct
          or delete its data in order to give support, fix problems and keep the service secure. We keep a log of
          the changes they make from our admin panel. No method of storage or transmission is completely secure, but we
          take reasonable steps to protect your information.
        </p>
      </section>

      <section>
        <h2>5. How long we keep it</h2>
        <p>
          We keep your data while your account is active. When you delete your account, your account and all your
          company data are permanently deleted from our live database straight away; copies in routine backups are
          removed as those backups expire. Error reports linked to your company are deleted with it.
        </p>
        <p className="mt-3">
          One thing is not deleted with your account: our log of changes made by our staff. We keep it for
          security and accountability, and it is not removed automatically. If our staff changed or deleted
          something in your account, the log can include the details involved, such as your company name, email
          address, GSTIN or a copy of the record.
        </p>
        <p className="mt-3">
          Under GST law you may need to keep your invoices and books for several
          years — please export anything you need (PDF or Excel) before deleting your account.
        </p>
      </section>

      <section>
        <h2>6. Your choices and rights</h2>
        <ul>
          <li>You can view and correct your details at any time under <em>My Profile</em> and <em>Settings</em>.</li>
          <li>You can export your documents and reports as PDF or Excel.</li>
          <li>
            You can delete your account and its data from inside the app, or ask us to do it —
            see <Link to="/delete-account">Delete your account</Link>.
          </li>
          <li>You can raise any privacy question or complaint, including under India’s Digital Personal Data Protection Act, 2023, through <em>Help &amp; Support</em> in the app.</li>
        </ul>
      </section>

      <section>
        <h2>7. Children</h2>
        <p>GSTInvoice Pro is a business tool for adults. It is not meant for anyone under 18, and we do not knowingly collect data from children.</p>
      </section>

      <section>
        <h2>8. Changes to this policy</h2>
        <p>If we change this policy we will update this page and its effective date. Significant changes will also be shown in the app.</p>
      </section>

      <section>
        <h2>9. Contact</h2>
        <p>{LEGAL_OPERATOR} · <a href={SITE}>{SITE.replace('https://', '')}</a> · <em>Help &amp; Support</em> in the app</p>
      </section>
    </LegalLayout>
  );
}

export function DeleteAccountInfo() {
  return (
    <LegalLayout title="Delete your GSTInvoice Pro account">
      <section>
        <p>
          You can permanently delete your GSTInvoice Pro account and its data at any time, from the app or
          the website. This page explains how, what is deleted and what we keep.
        </p>
      </section>

      <section>
        <h2>Delete it yourself (fastest)</h2>
        <ol>
          <li>Sign in to the GSTInvoice Pro app or to <a href={SITE}>{SITE.replace('https://', '')}</a> as the account owner.</li>
          <li>Open <strong>My Profile</strong> from the menu.</li>
          <li>Scroll to <strong>Delete account</strong> and tap <strong>Delete my account</strong>.</li>
          <li>Type <strong>DELETE</strong> to confirm. Your account is deleted immediately and you are signed out.</li>
        </ol>
      </section>

      <section>
        <h2>Can’t sign in?</h2>
        <p>
          Use <strong>Forgot password?</strong> on the sign-in screen to reset your password, then follow the
          steps above. You don’t need the app installed — you can delete your account from the website.
        </p>
      </section>

      <section>
        <h2>What is deleted</h2>
        <ul>
          <li>Your login (email, password, MPIN) and profile.</li>
          <li>Your company details, including GSTIN, bank and UPI details, logo, signature and stamp.</li>
          <li>All customers, items, invoices, quotations, delivery challans, credit and debit notes, receipts and reports.</li>
          <li>All auditor accounts and permissions you created for your company.</li>
        </ul>
        <p className="mt-3">
          Deletion cannot be undone. Data is removed from our live database immediately; copies in routine backups
          are removed as those backups expire.
        </p>
      </section>

      <section>
        <h2>What we keep</h2>
        <p>
          We keep our log of changes made by our staff, for security and accountability. If our staff changed or
          deleted something in your account, the log can include the details involved, such as your company name,
          email address, GSTIN or a copy of the record. It is not removed automatically. See section 5 of
          our <Link to="/privacy">Privacy Policy</Link>.
        </p>
      </section>

      <section>
        <h2>Before you delete</h2>
        <p>
          Indian GST law requires businesses to keep their invoices and accounts for several years. Download any
          invoices and reports you need (PDF or Excel) before deleting your account — we cannot recover them afterwards.
        </p>
      </section>

      <section>
        <h2>Auditors</h2>
        <p>
          Auditor logins belong to the company that created them. To remove your auditor access, ask that company’s
          owner to delete it under <em>Auditor Management</em>.
        </p>
      </section>
    </LegalLayout>
  );
}
