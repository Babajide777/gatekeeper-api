import type { MailMessage } from '../../../lib/mailer.js';
import { button, escapeHtml, layout } from './layout.js';

export function passwordResetEmail(input: {
  to: string;
  name: string;
  link: string;
  expiresInMinutes: number;
}): MailMessage {
  const { to, name, link, expiresInMinutes } = input;
  return {
    to,
    subject: 'Reset your password',
    text: `Hi ${name},\n\nSomeone asked to reset the password for your account. To choose a new one, open:\n\n${link}\n\nThis link expires in ${expiresInMinutes} minutes and works once. If you didn't ask for this, ignore this email; your password won't change.\n`,
    html: layout(
      'Reset your password',
      `<p>Hi ${escapeHtml(name)},</p>
<p>Someone asked to reset the password for your account. To choose a new one, use the button below.</p>
${button(link, 'Choose a new password')}
<p>This link expires in ${expiresInMinutes} minutes and works once. If you didn't ask for this, you can ignore this email; your password won't change.</p>`,
    ),
  };
}
