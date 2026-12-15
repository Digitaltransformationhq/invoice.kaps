/**
 * GST rates offered wherever a rate is picked. 12% and 28% were mostly
 * withdrawn in September 2025 but stay listed: older invoices still carry them
 * and must remain editable.
 */
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

export const GST_RATE_OPTIONS = GST_RATES.map((rate) => ({ value: String(rate), label: `${rate}%` }));
