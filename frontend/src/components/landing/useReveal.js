import { useEffect, useRef } from 'react';

// Fades a section in as it scrolls into view. Content stays visible without JavaScript, with
// reduced motion (CSS), and if IntersectionObserver is missing; this only adds the entrance.
export function useReveal() {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !('IntersectionObserver' in window)) return undefined;
    const items = [...root.querySelectorAll('[data-reveal]')];
    const fold = window.innerHeight;
    for (const el of items) if (el.getBoundingClientRect().top > fold) el.dataset.reveal = 'hidden';
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.dataset.reveal = 'shown';
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  return ref;
}
