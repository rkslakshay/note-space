// Runs before every test file. jsdom implements the DOM but not layout or some browser APIs; these
// are the minimum stand-ins the app and ProseMirror touch. They return neutral values and change no
// application logic.
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Browser-environment tests only (build/ tests run in plain Node).
if (typeof window !== 'undefined') {
  if (!window.matchMedia) {
    window.matchMedia = (query) => ({
      matches: false, media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; },
    });
  }

  // ProseMirror measures positions when focusing or scrolling; jsdom has no layout.
  const emptyRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} };
  const emptyRects = () => Object.assign([emptyRect], { item: () => emptyRect });
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => emptyRect;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = emptyRects;
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (!document.elementFromPoint) document.elementFromPoint = () => null;

  if (!window.IntersectionObserver) {
    window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  }
  if (!window.ResizeObserver) {
    window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
}

afterEach(() => {
  if (typeof window === 'undefined') return;
  cleanup();
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage unavailable */ }
});
