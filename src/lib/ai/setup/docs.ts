// ============================================================
// The knowledge-base documents a setup run proposes.
//
// Built from the profile by plain code, not by another model call:
// the facts are already extracted, and a document that is a faithful
// listing of them can't drift from what the owner reviewed.
// ============================================================

import { SETUP_DOC_PREFIX, type BusinessProfile, type KnowledgeDraft } from './types'

function doc(title: string, parts: (string | false | null | undefined)[]): KnowledgeDraft | null {
  const content = parts.filter((p): p is string => Boolean(p)).join('\n\n').trim()
  return content ? { title: `${SETUP_DOC_PREFIX}${title}`, content } : null
}

const labelled = (label: string, value: string) => (value ? `${label}: ${value}` : '')
const listed = (label: string, items: string[]) =>
  items.length ? `${label}:\n${items.map((i) => `- ${i}`).join('\n')}` : ''

export function profileToDocs(p: BusinessProfile): KnowledgeDraft[] {
  const who = p.name || 'El negocio'

  const about = doc('El negocio', [
    p.summary && `${who}: ${p.summary}`,
    labelled('Cliente típico', p.customer),
    listed('Por qué elegirnos', p.differentiators),
    labelled('Dónde atiende', p.coverage),
  ])

  const offer = doc(
    'Productos y servicios',
    p.offerings.map((o) =>
      [
        `${o.name}${o.detail ? `: ${o.detail}` : ''}`,
        o.price ? `Precio: ${o.price}` : 'Precio: no publicado; se cotiza.',
      ].join('\n'),
    ),
  )

  const faq = doc(
    'Preguntas frecuentes',
    p.faqs.map((f) => `Pregunta: ${f.question}\nRespuesta: ${f.answer}`),
  )

  const contact = doc('Contacto, horario y ubicación', [
    labelled('Horario de atención', p.hours),
    listed('Direcciones', p.locations),
    labelled('Teléfonos', p.contact.phones.join(', ')),
    labelled('WhatsApp', p.contact.whatsapp.join(', ')),
    labelled('Correos', p.contact.emails.join(', ')),
    listed('Redes sociales', p.contact.socials),
  ])

  const terms = doc('Pagos, envíos y políticas', [
    labelled('Medios de pago', p.payments),
    labelled('Envíos y entregas', p.shipping),
    labelled('Cambios, devoluciones y garantías', p.policies),
  ])

  return [about, offer, faq, contact, terms].filter((d): d is KnowledgeDraft => d !== null)
}
