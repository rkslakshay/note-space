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

// Development only: shows the message in the server's terminal so codes and links can be used locally.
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

function compose({ subject, greeting, lines, code, link, footer }) {
  const text = [greeting, '', ...lines, ...(code ? ['', code, ''] : link ? ['', link.url, ''] : ['']), footer].join('\n');
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#1c1a16;max-width:480px;line-height:1.55">
<p>${escapeHtml(greeting)}</p>${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
${code ? `<p style="font-size:28px;letter-spacing:6px;font-weight:600;margin:20px 0">${escapeHtml(code)}</p>` : ''}
${link ? `<p style="margin:22px 0"><a href="${escapeHtml(link.url)}" style="background:#1c1a16;color:#faf8f3;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">${escapeHtml(link.label)}</a></p><p style="color:#6d675f;font-size:13px;word-break:break-all">${escapeHtml(link.url)}</p>` : ''}
<p style="color:#6d675f;font-size:13px">${escapeHtml(footer)}</p></div>`;
  return { subject, text, html };
}

const FOOTER = 'If you didn’t ask for this, you can ignore this email. Never share this code: NoteSpace will never ask you for it.';

export const templates = {
  login: (name, code) => ({ ...compose({ subject: `${code} is your NoteSpace sign-in code`, greeting: `Hi ${name},`, lines: ['Someone, hopefully you, entered your password. Use this code to finish signing in. It expires in 10 minutes.'], code, footer: 'If this wasn’t you, change your password: someone knows it. Never share this code.' }), tag: 'login' }),
  stepUp: (name, code, action) => ({ ...compose({ subject: `${code} confirms a security change`, greeting: `Hi ${name},`, lines: [`Use this code to ${action}. It expires in 10 minutes.`], code, footer: FOOTER }), tag: 'step-up' }),
  passwordReset: (name, url) => ({ ...compose({ subject: 'Reset your NoteSpace password', greeting: `Hi ${name},`, lines: ['Someone asked to reset the password of the NoteSpace account that uses this email address. To choose a new password, open this link. It works once and expires in 30 minutes.'], link: { url, label: 'Choose a new password' }, footer: 'If you didn’t ask for this, ignore this email: your password stays the same. Never forward this link.' }), tag: 'password-reset' }),
  passwordChanged: (name) => ({ ...compose({ subject: 'Your NoteSpace password was reset', greeting: `Hi ${name},`, lines: ['The password of your NoteSpace account was just reset using a link sent to this address, and every device was signed out.', 'If this wasn’t you, reset your password again straight away, and turn on two-step sign-in.'], footer: 'This is a security notice; there is nothing to do if you made this change.' }), tag: 'password-reset-notice' }),
};
