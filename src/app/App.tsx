import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { Toaster } from 'sonner';
import { AuthProvider } from '../contexts/AuthContext';
import { LandingPage } from './components/LandingPage';
import { ResetPassword } from './components/auth/ResetPassword';
import { PrivacyPolicy, DeleteAccountInfo } from './components/legal/LegalPages';
import { DashboardLayout } from './components/dashboard/DashboardLayout';
import { Dashboard } from './components/dashboard/Dashboard';
import { InvoiceList } from './components/invoices/InvoiceList';
import { InvoiceCreate } from './components/invoices/InvoiceCreate';
import { QuotationList } from './components/quotations/QuotationList';
import { QuotationCreate } from './components/quotations/QuotationCreate';
import { CustomerList } from './components/customers/CustomerList';
import { ItemsList } from './components/items/ItemsList';
import { DeliveryChallansList } from './components/delivery-challans/DeliveryChallansList';
import { DeliveryChallanCreate } from './components/delivery-challans/DeliveryChallanCreate';
import { CreditNotesList } from './components/credit-notes/CreditNotesList';
import { CreditNoteCreate } from './components/credit-notes/CreditNoteCreate';
import { ReceiptsList } from './components/receipts/ReceiptsList';
import { ReceiptCreate } from './components/receipts/ReceiptCreate';
import { OutstandingList } from './components/outstanding/OutstandingList';
import { ReportsDashboard } from './components/reports/ReportsDashboard';
import { MyProfile } from './components/profile/MyProfile';
import { Settings } from './components/settings/Settings';
import { HelpSupport } from './components/support/HelpSupport';
import { UserGuide } from './components/support/UserGuide';
import { GstCompliance } from './components/support/GstCompliance';
import { AuditorManagement } from './components/auditor/AuditorManagement';
import { ProtectedRoute } from './components/common/ProtectedRoute';
import { AppErrorBoundary } from './components/common/AppErrorBoundary';
import { InstallPrompt } from './components/common/InstallPrompt';
import { TOAST_MOBILE_OFFSET } from '../lib/safeArea';

// The platform admin panel is its own chunk: normal users never download it.
const AdminApp = lazy(() => import('./components/admin/AdminApp'));

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/delete-account" element={<DeleteAccountInfo />} />
            <Route path="/admin/*" element={<Suspense fallback={null}><AdminApp /></Suspense>} />
            <Route path="/app" element={<DashboardLayout />}>
              <Route index element={<ProtectedRoute permission="dashboard"><Dashboard /></ProtectedRoute>} />
              <Route path="dashboard" element={<ProtectedRoute permission="dashboard"><Dashboard /></ProtectedRoute>} />
              <Route path="invoices" element={<ProtectedRoute permission="invoices"><InvoiceList /></ProtectedRoute>} />
              <Route path="invoices/new" element={<ProtectedRoute permission="invoices"><InvoiceCreate /></ProtectedRoute>} />
              <Route path="quotations" element={<ProtectedRoute permission="quotations"><QuotationList /></ProtectedRoute>} />
              <Route path="quotations/new" element={<ProtectedRoute permission="quotations"><QuotationCreate /></ProtectedRoute>} />
              <Route path="customers" element={<ProtectedRoute permission="customers"><CustomerList /></ProtectedRoute>} />
              <Route path="items" element={<ProtectedRoute permission="items"><ItemsList /></ProtectedRoute>} />
              <Route path="delivery-challans" element={<ProtectedRoute permission="delivery-challans"><DeliveryChallansList /></ProtectedRoute>} />
              <Route path="delivery-challans/new" element={<ProtectedRoute permission="delivery-challans"><DeliveryChallanCreate /></ProtectedRoute>} />
              <Route path="credit-notes" element={<ProtectedRoute permission="credit-notes"><CreditNotesList /></ProtectedRoute>} />
              <Route path="credit-notes/new" element={<ProtectedRoute permission="credit-notes"><CreditNoteCreate /></ProtectedRoute>} />
              <Route path="receipts" element={<ProtectedRoute permission="receipts"><ReceiptsList /></ProtectedRoute>} />
              <Route path="receipts/new" element={<ProtectedRoute permission="receipts"><ReceiptCreate /></ProtectedRoute>} />
              <Route path="outstanding" element={<ProtectedRoute permission="outstanding"><OutstandingList /></ProtectedRoute>} />
              <Route path="payment-vouchers/*" element={<Navigate to="/app" replace />} />
              <Route path="reports" element={<ProtectedRoute permission="reports"><ReportsDashboard /></ProtectedRoute>} />
              <Route path="auditor-management" element={<ProtectedRoute ownerOnly permission="auditor-management"><AuditorManagement /></ProtectedRoute>} />
              <Route path="profile" element={<MyProfile />} />
              <Route path="settings" element={<Settings />} />
              <Route path="help" element={<HelpSupport />} />
              <Route path="help/user-guide" element={<UserGuide />} />
              <Route path="help/gst-compliance" element={<GstCompliance />} />
            </Route>
          </Routes>
          <InstallPrompt />
          <Toaster position="top-right" richColors mobileOffset={TOAST_MOBILE_OFFSET} />
        </BrowserRouter>
      </AuthProvider>
    </AppErrorBoundary>
  );
}
