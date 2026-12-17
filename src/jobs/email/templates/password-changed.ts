import type { MailMessage } from '../../../lib/mailer.js';
import { button, escapeHtml, layout } from './layout.js';

export function passwordChangedEmail(input: {
  to: string;
  name: string;
  at: Date;
  ip?: string | undefined;
  forgotPasswordLink: string;
}): MailMessage {
  const { to, name, at, ip, forgotPasswordLink } = input;
  const when = at.toUTCString();
  const from = ip ?? 'unknown';
  return {
    to,
    subject: 'Your password was changed',
    text: `Hi ${name},\n\nThe password for your account was changed.\n\nTime: ${when}\nIP address: ${from}\n\nYou've been signed out on every device. If this wasn't you, reset your password straight away:\n\n${forgotPasswordLink}\n`,
    html: layout(
      'Your password was changed',
      `<p>Hi ${escapeHtml(name)},</p>
<p>The password for your account was changed.</p>
<table role="presentation" style="font-size:14px;border-collapse:collapse">
<tr><td style="padding:4px 16px 4px 0;color:#6a737d">Time</td><td style="padding:4px 0">${escapeHtml(when)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6a737d">IP address</td><td style="padding:4px 0">${escapeHtml(from)}</td></tr>
</table>
<p>You've been signed out on every device. If this wasn't you, reset your password straight away.</p>
${button(forgotPasswordLink, 'Reset password')}`,
    ),
  };
}
