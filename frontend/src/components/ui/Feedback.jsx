export function Spinner({ size = 16, className = '' }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent opacity-70 ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

export function PageLoader({ fullScreen = false }) {
  return (
    <div className={`flex items-center justify-center text-fg-3 ${fullScreen ? 'h-full' : 'h-64'}`}>
      <Spinner size={18} />
    </div>
  );
}

export function EmptyState({ icon: Icon, title, message, action, compact = false }) {
  return (
    <div className={`flex flex-col items-center justify-center px-6 text-center ${compact ? 'py-10' : 'py-24'}`}>
      <Icon size={26} strokeWidth={1.4} className="mb-4 text-fg-4" aria-hidden="true" />
      <h3 className="title-note text-xl">{title}</h3>
      {message && <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-fg-3">{message}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// Inline error / notice banner.
export function Notice({ tone = 'danger', icon: Icon, children, action, className = '' }) {
  const tones = {
    danger: 'bg-danger-soft text-danger-text',
    warning: 'bg-warning-soft text-warning-text',
    success: 'bg-success-soft text-success-text',
  };
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control px-3 py-2 text-[13px] ${tones[tone]} ${className}`}>
      {Icon && <Icon size={15} className="shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1 font-medium">{children}</span>
      {action && <div className="flex gap-1.5">{action}</div>}
    </div>
  );
}

export function NoteGridSkeleton({ count = 6 }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card flex h-52 flex-col p-4">
          <div className="skeleton h-5 w-2/3" />
          <div className="skeleton mt-4 h-3 w-full" />
          <div className="skeleton mt-2 h-3 w-5/6" />
          <div className="skeleton mt-2 h-3 w-1/2" />
          <div className="skeleton mt-auto h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

export function NoteListSkeleton({ count = 6 }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-line py-3.5 last:border-0">
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-1/3" />
            <div className="skeleton mt-2 h-3 w-2/3" />
          </div>
          <div className="skeleton h-3 w-16" />
        </div>
      ))}
    </div>
  );
}
