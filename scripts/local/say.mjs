// Makes sample clients write on the local WhatsApp.
//   node scripts/local/run.mjs say "Hola, ¿en qué habíamos quedado?" 1 2 3 5 6
import crypto from 'node:crypto'

const [text, ...who] = process.argv.slice(2)
for (const n of who) {
  const phone = `5690000000${n}`
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'muestra', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '56900000000', phone_number_id: '100000000000001' },
      contacts: [{ wa_id: phone, profile: { name: '' } }],
      messages: [{ from: phone, id: `wamid.muestra.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
    } }] }],
  })
  const signature = crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex')
  const res = await fetch(`${process.env.NEXT_PUBLIC_SITE_URL}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${signature}` },
    body,
  })
  console.log(phone, res.status)
}
