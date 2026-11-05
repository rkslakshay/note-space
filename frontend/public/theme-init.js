// Apply the saved theme before first paint to avoid a flash (external file so the CSP can forbid inline scripts).
// 'light' | 'dark' | 'system' (default).
try {
  var t = localStorage.getItem('ns-theme');
  if (t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
} catch (e) {}
