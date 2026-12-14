import type { MailMessage } from '../lib/mailer.js';

/** Escapes user-controlled text before it goes into HTML (names, user agents). */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2328">
    <table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">
      <tr><td>
        <h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>
        ${bodyHtml}
        <p style="font-size:12px;color:#6a737d;margin-top:32px">Gatekeeper · You're receiving this because of activity on your account.</p>
      </td></tr>
    </table>
  </body>
</html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#1f6feb;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:#6a737d">Or paste this link into your browser:<br><span style="word-break:break-all">${escapeHtml(href)}</span></p>`;
}

export function verificationEmail(input: {
  to: string;
  name: string;
  link: string;
  expiresInHours: number;
}): MailMessage {
  const { to, name, link, expiresInHours } = input;
  return {
    to,
    subject: 'Verify your email address',
    text: `Hi ${name},\n\nConfirm your email address to activate your account:\n\n${link}\n\nThis link expires in ${expiresInHours} hours and works once. If you didn't create an account, ignore this email.\n`,
    html: layout(
      'Verify your email address',
      `<p>Hi ${escapeHtml(name)},</p>
<p>Confirm your email address to activate your account.</p>
${button(link, 'Verify email')}
<p>This link expires in ${expiresInHours} hours and works once. If you didn't create an account, you can ignore this email.</p>`,
    ),
  };
}

export function welcomeEmail(input: { to: string; name: string; loginLink: string }): MailMessage {
  const { to, name, loginLink } = input;
  return {
    to,
    subject: 'Your account is ready',
    text: `Hi ${name},\n\nYour email is verified and your account is ready. Log in here:\n\n${loginLink}\n`,
    html: layout(
      'Your account is ready',
      `<p>Hi ${escapeHtml(name)},</p>
<p>Your email is verified and your account is ready to use.</p>
${button(loginLink, 'Log in')}`,
    ),
  };
}

export function loginNotificationEmail(input: {
  to: string;
  name: string;
  at: Date;
  ip?: string | undefined;
  userAgent?: string | undefined;
}): MailMessage {
  const { to, name, at, ip, userAgent } = input;
  const when = at.toUTCString();
  const details: [string, string][] = [
    ['Time', when],
    ['IP address', ip ?? 'unknown'],
    ['Device', userAgent ?? 'unknown'],
  ];

  return {
    to,
    subject: 'New sign-in to your account',
    text: `Hi ${name},\n\nYour account was just signed in to.\n\n${details.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nIf this was you, there's nothing to do. If it wasn't, reset your password and sign out of all sessions straight away.\n`,
    html: layout(
      'New sign-in to your account',
      `<p>Hi ${escapeHtml(name)},</p>
<p>Your account was just signed in to.</p>
<table role="presentation" style="font-size:14px;border-collapse:collapse">
${details.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6a737d">${escapeHtml(k)}</td><td style="padding:4px 0">${escapeHtml(v)}</td></tr>`).join('\n')}
</table>
<p>If this was you, there's nothing to do. If it wasn't, reset your password and sign out of all sessions straight away.</p>`,
    ),
  };
}
