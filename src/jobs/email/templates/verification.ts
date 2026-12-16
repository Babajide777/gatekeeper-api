import type { MailMessage } from '../../../lib/mailer.js';
import { button, escapeHtml, layout } from './layout.js';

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
