import type { MailMessage } from '../../../lib/mailer.js';
import { button, escapeHtml, layout } from './layout.js';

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
