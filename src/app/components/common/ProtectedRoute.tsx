import { ReactNode } from 'react';
import { Link } from 'react-router';
import { PowerOff } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { isFeatureOn, useFeatureFlags } from '../../../lib/platformConfig';
import { PermissionDenied } from './PermissionDenied';

interface ProtectedRouteProps {
  children: ReactNode;
  permission?: string;
  ownerOnly?: boolean;
}

function FeatureOff() {
  return (
    <div className="flex items-center justify-center min-h-[400px]">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
          <PowerOff className="w-8 h-8 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-semibold text-foreground mb-2">Not available right now</h2>
        <p className="text-muted-foreground mb-6">
          This section is currently switched off for your account. Contact support if you need it.
        </p>
        <Link
          to="/app"
          className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded hover:bg-accent/90 transition-colors"
        >
          Go to Dashboard
        </Link>
      </div>
    </div>
  );
}

export function ProtectedRoute({ children, permission, ownerOnly = false }: ProtectedRouteProps) {
  const { user, hasPermission } = useAuth();
  const flags = useFeatureFlags(user?.company_id);

  // Switched off from the admin panel, for everyone or for this company.
  if (permission && !isFeatureOn(flags, permission)) {
    return <FeatureOff />;
  }

  // Check owner-only access
  if (ownerOnly && user?.role !== 'owner') {
    return <PermissionDenied />;
  }

  // Check permission if specified
  if (permission && user?.role !== 'owner' && !hasPermission(permission)) {
    return <PermissionDenied />;
  }

  return <>{children}</>;
}
