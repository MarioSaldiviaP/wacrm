import nodemailer, { type Transporter } from 'nodemailer'

import { BRAND } from './brand'

// ============================================================
// Mail the app writes itself: today, the PIN of a client's sheet. It
// leaves through an ordinary mailbox (SMTP_USER and SMTP_PASS, Gmail
// unless SMTP_HOST says another one), so whoever answers it reaches a
// person.
// ============================================================

const LOCAL = /^(localhost|127\.0\.0\.1)$/
const WAIT_MS = 10_000

let transport: Transporter | null = null

/** Throws when it doesn't leave: whoever asks for it has another way to offer. */
export async function sendMail({ as = BRAND.name, ...mail }: { to: string; subject: string; text: string; html: string; /** Who it says it is from. */ as?: string }) {
  const { SMTP_HOST: host = 'smtp.gmail.com', SMTP_PORT, SMTP_USER: user, SMTP_PASS: pass, MAIL_FROM } = process.env
  if (!user || !pass) throw new Error('SMTP_USER and SMTP_PASS are not set')
  const port = Number(SMTP_PORT) || 465
  transport ??= nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    // Never the password in the clear; a test server on this machine has no TLS.
    requireTLS: !LOCAL.test(host),
    auth: { user, pass },
    connectionTimeout: WAIT_MS,
    greetingTimeout: WAIT_MS,
    socketTimeout: WAIT_MS,
  })
  await transport.sendMail({
    ...mail,
    from: MAIL_FROM || { name: as, address: user },
    headers: { 'Auto-Submitted': 'auto-generated' },
  })
}
