import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

export class MailError extends Error {}

// Mailjet Send API v3.1 (free plan: 6,000 emails a month, 200 a day). The sender address must be
// validated in Mailjet. Errors come back per message, under Messages[].Errors.
function mailjet({ mailjetKey, mailjetSecret, mailjetUrl, fromEmail, fromName }) {
  const auth = `Basic ${Buffer.from(`${mailjetKey}:${mailjetSecret}`).toString('base64')}`;
  return async ({ to, subject, text, html, tag }) => {
    let res;
    try {
      res = await fetch(`${mailjetUrl}/v3.1/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: auth },
        body: JSON.stringify({
          Messages: [{ From: { Email: fromEmail, Name: fromName }, To: [{ Email: to }], Subject: subject, TextPart: text, HTMLPart: html, CustomID: tag }],
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new MailError(`Mailjet unreachable: ${err.message}`);
    }
    const data = await res.json().catch(() => null);
    const message = data?.Messages?.[0];
    if (!res.ok || message?.Status !== 'success') {
      const detail = message?.Errors?.map((e) => `${e.ErrorCode || e.StatusCode}: ${e.ErrorMessage}`).join('; ') || `HTTP ${res.status}`;
      throw new MailError(`Mailjet did not accept the message (${detail})`);
    }
    return { id: message.To?.[0]?.MessageUUID ?? null };
  };
}

// Development only: shows the message in the server's terminal so codes can be used locally.
const consoleDriver = () => async ({ to, subject, text }) => {
  console.log(`\n--- Email (MAIL_DRIVER=console, not sent) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---------------------------------------------\n`);
  return { id: null };
};

// Tests only: one JSON file per message, so a test can read the code it was sent.
const outboxDriver = ({ outboxDir }) => async (message) => {
  await fs.mkdir(outboxDir, { recursive: true });
  const name = `${Date.now()}-${crypto.randomUUID()}.json`;
  await fs.writeFile(path.join(outboxDir, name), JSON.stringify({ ...message, sentAt: new Date().toISOString() }));
  return { id: name };
};

const noneDriver = () => async () => { throw new MailError('Email is not configured on this server'); };

const drivers = { mailjet, console: consoleDriver, outbox: outboxDriver, none: noneDriver };
const send = drivers[config.mail.driver](config.mail);

export const mail = {
  driver: config.mail.driver,
  available: config.mail.driver !== 'none',
  send,
};

// --- Messages. Plain text first; the HTML is the same words with light formatting. ---

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function compose({ subject, greeting, lines, code, footer }) {
  const text = [greeting, '', ...lines, ...(code ? ['', code, ''] : ['']), footer].join('\n');
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#1c1a16;max-width:480px;line-height:1.55">
<p>${escapeHtml(greeting)}</p>${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
${code ? `<p style="font-size:28px;letter-spacing:6px;font-weight:600;margin:20px 0">${escapeHtml(code)}</p>` : ''}
<p style="color:#6d675f;font-size:13px">${escapeHtml(footer)}</p></div>`;
  return { subject, text, html };
}

const FOOTER = 'If you didn’t ask for this, you can ignore this email. Never share this code: NoteSpace will never ask you for it.';

export const templates = {
  verifyEmail: (name, code) => ({ ...compose({ subject: `${code} is your NoteSpace verification code`, greeting: `Hi ${name},`, lines: ['Use this code to confirm your email address. It expires in 10 minutes.'], code, footer: FOOTER }), tag: 'verify-email' }),
  changeEmail: (name, code) => ({ ...compose({ subject: `${code} confirms your new NoteSpace email`, greeting: `Hi ${name},`, lines: ['Use this code to make this your NoteSpace email address. It expires in 10 minutes.'], code, footer: FOOTER }), tag: 'change-email' }),
  login: (name, code) => ({ ...compose({ subject: `${code} is your NoteSpace sign-in code`, greeting: `Hi ${name},`, lines: ['Someone, hopefully you, entered your password. Use this code to finish signing in. It expires in 10 minutes.'], code, footer: 'If this wasn’t you, change your password: someone knows it. Never share this code.' }), tag: 'login' }),
  stepUp: (name, code, action) => ({ ...compose({ subject: `${code} confirms a security change`, greeting: `Hi ${name},`, lines: [`Use this code to ${action}. It expires in 10 minutes.`], code, footer: FOOTER }), tag: 'step-up' }),
  emailChangeRequested: (name, newEmail) => ({ ...compose({ subject: 'Your NoteSpace email is being changed', greeting: `Hi ${name},`, lines: [`Someone signed in to your account asked to change its email to ${newEmail}. It changes only once that address is confirmed.`, 'If this wasn’t you, change your password now.'], footer: 'This is a security notice; there is nothing to do if you made this change.' }), tag: 'email-change-notice' }),
  emailChanged: (name, newEmail) => ({ ...compose({ subject: 'Your NoteSpace email was changed', greeting: `Hi ${name},`, lines: [`Your NoteSpace account now uses ${newEmail}. Sign-in codes and notices will go there.`, 'If this wasn’t you, contact the operator of this NoteSpace server.'], footer: 'This is a security notice.' }), tag: 'email-changed-notice' }),
};
