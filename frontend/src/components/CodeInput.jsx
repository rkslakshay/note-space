import { useEffect, useState } from 'react';

// A 6-digit one-time code. Digits only (pasted spaces or dashes are dropped); phones offer the code
// from their SMS/email suggestions via autocomplete="one-time-code". Calls onComplete when full.
export function CodeInput({ value, onChange, onComplete, disabled, ...props }) {
  return (
    <input
      {...props}
      value={value}
      disabled={disabled}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      spellCheck={false}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
        onChange(digits);
        if (digits.length === 6) onComplete?.(digits);
      }}
      className="input !h-12 text-center font-mono !text-[22px] tracking-[0.45em] tabular-nums placeholder:tracking-[0.3em]"
      placeholder="••••••"
    />
  );
}

// Seconds until `date` (0 once passed), ticking every second.
export function useSecondsUntil(date) {
  const target = date ? new Date(date).getTime() : 0;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!target || target <= Date.now()) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  return Math.max(0, Math.ceil((target - now) / 1000));
}

// The server's reason for a refused code, so screens can say what to do next.
export const codeReason = (err) => err?.response?.data?.details?.[0]?.reason;
