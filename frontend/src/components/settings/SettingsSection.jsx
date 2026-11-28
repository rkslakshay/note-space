// Layout shared by the settings sections: heading and explanation on the left, controls on the right.
export function Section({ id, title, description, children }) {
  return (
    <section id={`section-${id}`} aria-labelledby={id} className="grid scroll-mt-28 gap-x-10 gap-y-4 border-t border-line py-8 first:border-t-0 first:pt-2 md:grid-cols-[180px_minmax(0,1fr)] lg:scroll-mt-16">
      <div>
        <h2 id={id} tabIndex={-1} className="title-note text-lg outline-none">{title}</h2>
        {description && <p className="mt-1 text-[13px] leading-relaxed text-fg-3">{description}</p>}
      </div>
      <div className="min-w-0 max-w-[440px]">{children}</div>
    </section>
  );
}

export function ReadOnlyRow({ label, children }) {
  return (
    <div>
      <p className="mb-1 text-[13px] font-medium text-fg-2">{label}</p>
      <p className="break-words text-sm text-fg">{children}</p>
    </div>
  );
}

