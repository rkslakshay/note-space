// How strong a new password looks, as four bars and a hint (see utils/password).
export default function StrengthMeter({ strength }) {
  const color = { 1: 'bg-danger', 2: 'bg-warning', 3: 'bg-success', 4: 'bg-success' }[strength.score];
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={`h-1 flex-1 rounded-full transition-colors duration-150 ${n <= strength.score ? color : 'bg-surface-3'}`} />
        ))}
      </div>
      <p className="mt-1.5 text-xs text-fg-3">
        <span className="font-medium text-fg-2">{strength.label}.</span> {strength.hint}
      </p>
    </div>
  );
}
