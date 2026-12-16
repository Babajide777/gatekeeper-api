import type { MailMessage } from '../../../lib/mailer.js';
import { escapeHtml, layout } from './layout.js';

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
