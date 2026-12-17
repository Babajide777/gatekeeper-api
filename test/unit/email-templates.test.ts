import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  loginNotificationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
  welcomeEmail,
} from '../../src/jobs/email/templates/index.js';

describe('email templates', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;',
    );
  });

  it('never lets a user-controlled name inject markup', () => {
    const email = verificationEmail({
      to: 'a@example.com',
      name: '<img src=x onerror=alert(1)>',
      link: 'https://app.example.com/verify-email?token=abc',
      expiresInHours: 24,
    });
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('puts the verification link in both the HTML and the plain-text part', () => {
    const link = 'https://app.example.com/verify-email?token=abc_123-XYZ';
    const email = verificationEmail({ to: 'a@example.com', name: 'Ada', link, expiresInHours: 24 });
    expect(email.subject).toBe('Verify your email address');
    expect(email.text).toContain(link);
    expect(email.html).toContain(`href="${link}"`);
    expect(email.text).toContain('24 hours');
  });

  it('links the welcome email to the login page', () => {
    const email = welcomeEmail({
      to: 'a@example.com',
      name: 'Ada',
      loginLink: 'https://app.example.com/login',
    });
    expect(email.text).toContain('https://app.example.com/login');
  });

  it('shows sign-in details and escapes the user agent', () => {
    const email = loginNotificationEmail({
      to: 'a@example.com',
      name: 'Ada',
      at: new Date('2026-12-14T19:47:08Z'),
      ip: '203.0.113.7',
      userAgent: 'Mozilla/5.0 <evil>',
    });
    expect(email.text).toContain('203.0.113.7');
    expect(email.text).toContain('Mon, 14 Dec 2026 19:47:08 GMT');
    expect(email.html).toContain('Mozilla/5.0 &lt;evil&gt;');
  });

  it('says "unknown" when sign-in details are missing', () => {
    const email = loginNotificationEmail({ to: 'a@example.com', name: 'Ada', at: new Date() });
    expect(email.text).toContain('IP address: unknown');
  });

  it('puts the reset link and its expiry in the password reset email', () => {
    const link = 'https://app.example.com/reset-password?token=abc';
    const email = passwordResetEmail({
      to: 'a@example.com',
      name: 'Ada',
      link,
      expiresInMinutes: 30,
    });
    expect(email.subject).toBe('Reset your password');
    expect(email.text).toContain(link);
    expect(email.html).toContain(`href="${link}"`);
    expect(email.text).toContain('30 minutes');
  });

  it('tells the user when and from where their password was changed', () => {
    const email = passwordChangedEmail({
      to: 'a@example.com',
      name: '<b>Ada</b>',
      at: new Date('2026-12-17T14:00:00Z'),
      ip: '198.51.100.4',
      forgotPasswordLink: 'https://app.example.com/forgot-password',
    });
    expect(email.subject).toBe('Your password was changed');
    expect(email.text).toContain('198.51.100.4');
    expect(email.text).toContain('Thu, 17 Dec 2026 14:00:00 GMT');
    expect(email.text).toContain('https://app.example.com/forgot-password');
    expect(email.html).not.toContain('<b>Ada</b>');
  });
});
