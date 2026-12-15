import { useAuth } from '../../../contexts/AuthContext';

/**
 * Customer PIN code: six digits, optional, needed for e-invoices.
 *
 * Read-only for auditors: their saves go through auditor_data_request, which
 * does not carry pin_code, so an edit would look saved and be lost.
 */
export function PinCodeInput({ value, onChange, className }: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const { user } = useAuth();
  const isAuditor = user?.role === 'auditor';
  return (
    <>
      <input
        type="text"
        inputMode="numeric"
        aria-label="PIN code"
        pattern="[1-9][0-9]{5}"
        title="6-digit PIN code"
        maxLength={6}
        value={value}
        disabled={isAuditor}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder="400001"
        className={className}
      />
      <p className="mt-1 text-xs text-muted-foreground">
        {isAuditor ? 'Only the owner can change this.' : 'Needed for e-invoices.'}
      </p>
    </>
  );
}
