const COMMON = /^(password|passw0rd|qwerty|letmein|welcome|iloveyou|admin|abc123|123456|1234567|12345678|123456789|1234567890|11111111|00000000|notespace)/i;
const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '01234567890'];

function isPredictable(password, personal) {
  const lower = password.toLowerCase();
  if (COMMON.test(lower) || /^(.)\1+$/.test(lower)) return true;
  if (SEQUENCES.some((s) => s.includes(lower) || [...s].reverse().join('').includes(lower))) return true;
  return personal.some((p) => p && p.length >= 3 && lower.includes(p.toLowerCase()));
}

// Guidance only (the server's rule is 8 characters to 72 bytes). `personal` holds the user's own name
// and email: a password built from them is easy to guess. Returns a score of 1-4 with a label.
export function passwordStrength(password, personal = []) {
  if (!password) return null;
  if (password.length < 8) return { score: 1, label: 'Too short', hint: 'Use at least 8 characters.' };
  if (isPredictable(password, personal)) return { score: 1, label: 'Easy to guess', hint: 'Avoid common passwords and your own name or email.' };
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((re) => re.test(password)).length;
  if (password.length >= 16 || (password.length >= 12 && variety >= 3)) return { score: 4, label: 'Strong', hint: '' };
  if (password.length >= 12 || variety >= 3) return { score: 3, label: 'Good', hint: 'A few more characters would make it stronger.' };
  return { score: 2, label: 'Fair', hint: 'Longer is better: try several unrelated words.' };
}

export const passwordTooLong = (password) => new TextEncoder().encode(password).length > 72;
