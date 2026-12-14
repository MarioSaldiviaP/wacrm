// Meta puts a sample template, `hello_world`, in every WhatsApp Business
// account: an English "Welcome and congratulations!!" notice that proves
// the Cloud API can send. It belongs to Meta — the account can neither
// edit nor delete it (the API answers "#100 Need permission…") — and it
// is always approved, so it sits in every template picker as the one
// thing that can be sent to a customer by mistake.
//
// This edition keeps it out: the sync doesn't import it and clears a
// copy imported earlier.

export const META_SAMPLE_TEMPLATE = 'hello_world'

export function isMetaSampleTemplate(name: unknown): boolean {
  return typeof name === 'string' && name.trim().toLowerCase() === META_SAMPLE_TEMPLATE
}
