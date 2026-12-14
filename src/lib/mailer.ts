import nodemailer from 'nodemailer';
import type { Config } from '../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Anything that can deliver an email. Tests pass a fake that records messages. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
  close(): void;
}

/**
 * SMTP mailer. In development SMTP points at Mailpit, which catches every
 * message in a local inbox; in production it points at a real provider (SES,
 * Postmark, Resend…) through the same SMTP settings, with no code change.
 */
export function createSmtpMailer(config: Config): Mailer {
  const { host, port, secure, user, password, from } = config.mail;

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user && password ? { auth: { user, pass: password } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    async send(message) {
      await transport.sendMail({ from, ...message });
    },
    close() {
      transport.close();
    },
  };
}
