import type { VoiceCall } from '@/components/calls/call-card';
import type { TranscriptTurn } from './call-event';

// Sample calls for demo mode. Made-up people and companies: nothing here
// is read from or written to the account. Times are relative to `now`
// so the figures and the 14-day chart always look current.

export type DemoCall = VoiceCall & {
  phone: string | null;
  contact: {
    name: string | null;
    company: string | null;
    conversations: null;
  } | null;
};

type Line = readonly ['a' | 'u', string];

const AGENT = 'Sofía · asistente IA';
// Measured on real calls: voice + model + phone line, per minute.
const PER_MINUTE_USD = 0.17;

/** Spreads the lines over the call, about 2.4 s per word. */
function talk(lines: readonly Line[], duration: number): TranscriptTurn[] {
  const words = lines.map(([, text]) => text.split(' ').length);
  const total = words.reduce((s, n) => s + n, 0);
  let at = 2;
  return lines.map(([who, text], i) => {
    const turn = {
      role: who === 'a' ? 'agent' : 'user',
      text,
      at: Math.round(at),
    } as const;
    at += (words[i] / total) * (duration - 4);
    return turn;
  });
}

interface Scene {
  name: string;
  company: string;
  phone: string;
  hoursAgo: number;
  minutes?: number;
  direction?: 'inbound' | 'outbound';
  status?: VoiceCall['status'];
  failure?: 'busy' | 'no-answer';
  scenario: string;
  objective: string;
  summary?: string;
  pain?: string;
  questions?: string;
  agreement?: string;
  next_step?: string;
  interest?: VoiceCall['interest'];
  outcome?: VoiceCall['outcome'];
  whatsapp?: boolean;
  case?: boolean;
  lines?: readonly Line[];
}

const SCENES: Scene[] = [
  {
    // The ideal call: cold customer, real objection, quote and a meeting.
    name: 'Marcela Rojas',
    company: 'Restaurante El Puerto',
    phone: '+56 9 •••• 4471',
    hoursAgo: 0.4,
    minutes: 4.6,
    scenario: 'Cliente frío que cotizó hace meses',
    objective: 'Retomar la cotización y agendar una visita',
    summary:
      'Marcela cotizó en marzo y no compró por precio. Le interesó el arriendo mensual, pidió la cotización por WhatsApp y agendó una visita técnica el jueves a las 10:00.',
    pain: 'La compra al contado se le hace cara este año.',
    questions: '¿Cuánto sale el arriendo? ¿Incluye la mantención?',
    agreement:
      'Cotización de arriendo por WhatsApp hoy y visita el jueves 10:00.',
    next_step:
      'Enviar la cotización de arriendo y confirmar la visita del jueves.',
    interest: 'high',
    outcome: 'meeting',
    whatsapp: true,
    case: true,
    lines: [
      [
        'a',
        'Hola, ¿hablo con Marcela? Soy Sofía, la asistente virtual del equipo comercial. ¿Tienes un minuto?',
      ],
      ['u', 'Sí, dime.'],
      [
        'a',
        'En marzo cotizaste un equipo para tu cocina. ¿Lo resolviste o sigue pendiente?',
      ],
      ['u', 'Sigue pendiente. Lo encontré caro, la verdad.'],
      [
        'a',
        'Te entiendo. Muchos clientes parten arrendando: pagas un monto mensual y la mantención va incluida. ¿Te sirve que te lo cotice así?',
      ],
      ['u', '¿Y cuánto sería al mes, más o menos?'],
      [
        'a',
        'Depende del tamaño de tu cocina. ¿Cuántos litros usas al día, aproximadamente?',
      ],
      ['u', 'Unos veinte litros.'],
      [
        'a',
        'Perfecto. Te mando la cotización de arriendo por WhatsApp a este número. ¿Te parece si además un técnico pasa a verlo el jueves a las diez?',
      ],
      ['u', 'Ya, el jueves a las diez me sirve.'],
      [
        'a',
        'Listo. Te escribo por WhatsApp con la cotización y la confirmación del jueves. Gracias, Marcela.',
      ],
    ],
  },
  {
    name: 'Jorge Saavedra',
    company: 'Ferretería San Pablo',
    phone: '+56 9 •••• 1023',
    hoursAgo: 3,
    minutes: 2.8,
    scenario: 'Cliente que dejó de comprar hace 90 días',
    objective: 'Reactivar la reposición',
    summary:
      'Jorge dejó de comprar porque cambió de encargado de compras. Pidió reponer lo mismo del último pedido y pagar con su línea de crédito.',
    pain: 'El nuevo encargado no tenía el contacto.',
    agreement: 'Repetir el último pedido, pagado con línea de crédito.',
    next_step: 'Enviar el pedido por WhatsApp para que lo confirme.',
    interest: 'high',
    outcome: 'won',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Jorge. Soy Sofía, asistente virtual del equipo comercial. Hace tres meses que no te vemos. ¿Todo bien?',
      ],
      [
        'u',
        'Sí, es que cambiamos al encargado de compras y quedó todo en el aire.',
      ],
      [
        'a',
        'Entiendo. ¿Quieres que te deje listo el mismo pedido de la última vez?',
      ],
      ['u', 'Sí, lo mismo. Y lo pago con la línea de crédito.'],
      [
        'a',
        'Perfecto. Te lo envío por WhatsApp para que lo confirmes con un toque.',
      ],
    ],
  },
  {
    name: 'Daniela Fuentes',
    company: 'Casino Industrial Sur',
    phone: '+56 9 •••• 8892',
    hoursAgo: 0.05,
    status: 'started',
    scenario: 'Lead que no respondió por WhatsApp',
    objective: 'Calificar y ofrecer la cotización',
  },
  {
    name: 'Rodrigo Pérez',
    company: 'Hotel Bahía Azul',
    phone: '+56 9 •••• 4410',
    hoursAgo: 5,
    status: 'failed',
    failure: 'no-answer',
    scenario: 'Nunca contactado',
    objective: 'Primer contacto',
  },
  {
    name: 'Carolina Muñoz',
    company: 'Panadería La Espiga',
    phone: '+56 9 •••• 3377',
    hoursAgo: 7,
    status: 'failed',
    failure: 'busy',
    scenario: 'Cotización sin respuesta',
    objective: 'Retomar la cotización',
  },
  {
    name: 'Felipe Contreras',
    company: 'Distribuidora Andes',
    phone: '+56 9 •••• 5583',
    hoursAgo: 20,
    minutes: 3.4,
    scenario: 'Objeción: ya tiene proveedor',
    objective: 'Abrir una comparación',
    summary:
      'Felipe ya tiene proveedor y está conforme. Aceptó recibir una comparación de precios y plazos de despacho, sin compromiso.',
    pain: 'Los despachos de su proveedor llegan con dos días de atraso.',
    questions: '¿Despachan a regiones? ¿En cuántos días?',
    agreement: 'Enviar una comparación por WhatsApp.',
    next_step: 'Mandar la comparación y volver a escribirle el lunes.',
    interest: 'medium',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Felipe. Soy Sofía, asistente virtual del equipo comercial. ¿Cómo resuelves hoy la compra de insumos?',
      ],
      ['u', 'Ya tengo proveedor, gracias.'],
      ['a', 'Bien. ¿Y estás conforme con los despachos?'],
      ['u', 'Más o menos. Llegan atrasados, como dos días.'],
      [
        'a',
        '¿Te sirve que te mande una comparación de precio y plazo, sin compromiso?',
      ],
      ['u', 'Ya, mándala por WhatsApp.'],
    ],
  },
  {
    name: 'Ignacio Vera',
    company: 'Comercial Los Aromos',
    phone: '+56 9 •••• 2218',
    hoursAgo: 26,
    minutes: 2.1,
    scenario: 'Pide un precio especial',
    objective: 'Cotizar volumen',
    summary:
      'Ignacio pide un descuento por volumen que la asistente no puede dar. Quedó derivado a un vendedor con el chat completo.',
    questions: '¿Qué descuento me hacen por 40 unidades?',
    agreement: 'Un vendedor lo llama hoy antes de las 18:00.',
    next_step: 'Vendedor: llamar a Ignacio por el descuento por volumen.',
    interest: 'high',
    outcome: 'proposal',
    whatsapp: true,
    lines: [
      ['u', 'Necesito cuarenta unidades. ¿Qué descuento me pueden hacer?'],
      [
        'a',
        'Los descuentos por volumen los define el equipo. Te paso con un vendedor que te llama hoy antes de las seis. ¿Te parece?',
      ],
      ['u', 'Ya, perfecto.'],
    ],
  },
  {
    name: 'Patricia Soto',
    company: 'Minimarket Camila',
    phone: '+56 9 •••• 0091',
    hoursAgo: 30,
    minutes: 1.9,
    scenario: 'Factura por vencer',
    objective: 'Recordar el pago',
    summary:
      'Patricia no había visto la factura. Se comprometió a pagar el viernes con Webpay y pidió el link por WhatsApp.',
    agreement: 'Pago el viernes con el link de Webpay.',
    next_step: 'Enviar el link de pago y revisar el viernes.',
    interest: 'medium',
    outcome: 'won',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Patricia. Soy Sofía, asistente virtual. Te llamo porque una factura vence este viernes.',
      ],
      ['u', 'Ah, no la había visto.'],
      ['a', '¿Te mando el link de pago por WhatsApp?'],
      ['u', 'Sí, el viernes la pago.'],
    ],
  },
  {
    name: 'Andrés Lagos',
    company: 'Constructora Pehuén',
    phone: '+56 9 •••• 3302',
    hoursAgo: 48,
    minutes: 1.4,
    scenario: 'Confirmar una reunión',
    objective: 'Confirmar la visita de mañana',
    summary:
      'Andrés confirmó la reunión de mañana a las 16:00 y pidió que vaya el mismo vendedor.',
    agreement: 'Reunión confirmada mañana 16:00.',
    next_step: 'Avisar al vendedor que la reunión está confirmada.',
    interest: 'medium',
    outcome: 'meeting',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Andrés. Soy Sofía, asistente virtual. ¿Seguimos con la reunión de mañana a las cuatro?',
      ],
      ['u', 'Sí, confirmado. Que venga el mismo vendedor, por favor.'],
    ],
  },
  {
    name: 'Valentina Ortiz',
    company: 'Cafetería Grano Fino',
    phone: '+56 9 •••• 7120',
    hoursAgo: 52,
    minutes: 2.6,
    direction: 'inbound',
    scenario: 'Llamada entrante: stock y despacho',
    objective: 'Responder y cotizar',
    summary:
      'Valentina llamó para saber si hay stock y cuándo llega a Viña del Mar. Hay stock, despacho en 48 horas. Pidió la cotización por WhatsApp.',
    questions: '¿Tienen stock? ¿Cuándo llega a Viña?',
    agreement: 'Cotización por WhatsApp.',
    next_step: 'Enviar la cotización con despacho a Viña del Mar.',
    interest: 'high',
    whatsapp: true,
    lines: [
      ['u', 'Hola, quería saber si tienen stock y cuánto demora a Viña.'],
      [
        'a',
        'Hola, soy Sofía, asistente virtual. Sí hay stock, y a Viña llega en 48 horas. ¿Te mando la cotización por WhatsApp?',
      ],
      ['u', 'Sí, porfa.'],
    ],
  },
  {
    name: 'Tomás Herrera',
    company: 'Banquetería Los Robles',
    phone: '+56 9 •••• 6604',
    hoursAgo: 72,
    minutes: 3.1,
    scenario: 'Reclamo postventa',
    objective: 'Recoger el reclamo y derivar',
    summary:
      'Llegó una caja dañada. Mandará las fotos por WhatsApp y el equipo coordina el cambio.',
    pain: 'Una caja llegó rota en el último despacho.',
    agreement: 'Fotos por WhatsApp; el equipo coordina el cambio.',
    next_step: 'Revisar las fotos y coordinar el cambio.',
    interest: 'low',
    whatsapp: true,
    lines: [
      ['u', 'Me llegó una caja rota en el último pedido.'],
      [
        'a',
        'Lo siento, Tomás. ¿Me mandas fotos por WhatsApp? El equipo coordina el cambio hoy.',
      ],
      ['u', 'Ya, te las mando.'],
    ],
  },
  {
    name: 'Sebastián Núñez',
    company: 'Restobar La Esquina',
    phone: '+56 9 •••• 2290',
    hoursAgo: 96,
    minutes: 0.9,
    scenario: 'No quiere ser contactado',
    objective: 'Primer contacto',
    summary:
      'Pidió no recibir más llamadas ni mensajes. Quedó fuera de las campañas.',
    interest: 'none',
    outcome: 'lost',
    whatsapp: false,
    lines: [
      [
        'a',
        'Hola, soy Sofía, asistente virtual del equipo comercial. ¿Tienes un minuto?',
      ],
      ['u', 'No, gracias. No me llamen más.'],
      ['a', 'Entendido. No te contactaremos de nuevo. Que estés bien.'],
    ],
  },
  {
    name: 'Francisca Díaz',
    company: 'Colegio Santa Inés',
    phone: '+56 9 •••• 9945',
    hoursAgo: 130,
    minutes: 3.8,
    scenario: 'Compra con aprobación',
    objective: 'Dejar la cotización para su jefatura',
    summary:
      'Francisca necesita la aprobación de administración. Pidió la cotización en PDF y que la llamen después del día 5.',
    pain: 'Las compras pasan por administración.',
    agreement: 'Cotización en PDF hoy; llamar después del día 5.',
    next_step: 'Volver a llamar después del día 5.',
    interest: 'medium',
    outcome: 'proposal',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Francisca. Soy Sofía, asistente virtual. ¿Pudiste revisar la propuesta?',
      ],
      ['u', 'Sí, pero la tiene que aprobar administración.'],
      [
        'a',
        '¿Te la dejo en PDF para que la reenvíes? ¿Y te llamo después del cinco?',
      ],
      ['u', 'Perfecto, así.'],
    ],
  },
  {
    name: 'Matías Castro',
    company: 'Supermercado Don Lucho',
    phone: '+56 9 •••• 3381',
    hoursAgo: 170,
    status: 'failed',
    failure: 'no-answer',
    scenario: 'Cliente inactivo',
    objective: 'Reactivar',
  },
  {
    name: 'Camila Reyes',
    company: 'Pastelería Dulce Hogar',
    phone: '+56 9 •••• 6618',
    hoursAgo: 220,
    minutes: 2.3,
    scenario: 'Objeción: ahora no es momento',
    objective: 'Dejar la puerta abierta',
    summary:
      'No es momento: está cerrando temporada. Pidió que la contacten en marzo.',
    pain: 'Temporada alta, sin tiempo para evaluar.',
    agreement: 'Retomar en marzo.',
    next_step: 'Recordatorio para escribirle la primera semana de marzo.',
    interest: 'low',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Camila. Soy Sofía, asistente virtual. ¿Te sirve que veamos la cotización?',
      ],
      ['u', 'Ahora no, estoy a full con la temporada. En marzo, mejor.'],
      ['a', 'Perfecto, te escribo la primera semana de marzo.'],
    ],
  },
  {
    name: 'Luis Morales',
    company: 'Cocinería Doña Rosa',
    phone: '+56 9 •••• 1170',
    hoursAgo: 300,
    minutes: 2.9,
    scenario: 'Pedido recurrente por voz',
    objective: 'Tomar el pedido de la semana',
    summary:
      'Luis repitió su pedido semanal y pidió el link de pago. Pagó con Khipu.',
    agreement: 'Pedido semanal confirmado.',
    interest: 'high',
    outcome: 'won',
    whatsapp: true,
    lines: [
      [
        'a',
        'Hola, Luis. Soy Sofía, asistente virtual. ¿Te dejo el pedido de siempre?',
      ],
      ['u', 'Sí, el mismo. Mándame el link.'],
      ['a', 'Listo, te llega por WhatsApp.'],
    ],
  },
];

export function demoCalls(now = Date.now()): DemoCall[] {
  const calls = SCENES.map((s, i): DemoCall => {
    const status = s.status ?? 'done';
    const duration = s.minutes
      ? Math.round(s.minutes * 60)
      : status === 'started'
        ? 38
        : null;
    const lines: readonly Line[] =
      s.lines ??
      (status === 'started'
        ? [
            [
              'a',
              `Hola, ¿hablo con ${s.name.split(' ')[0]}? Soy Sofía, la asistente virtual del equipo comercial.`,
            ],
            ['u', 'Sí, con ella.'],
          ]
        : []);
    return {
      id: `demo-${i + 1}`,
      agent_name: AGENT,
      direction: s.direction ?? 'outbound',
      status,
      failure_reason: s.failure ?? null,
      duration_secs: duration,
      summary: s.summary ?? null,
      transcript: duration ? talk(lines, duration) : [],
      has_audio: false,
      accepts_whatsapp: status === 'done' ? (s.whatsapp ?? null) : null,
      agent_version: null,
      cost_usd: duration
        ? Math.round((duration / 60) * PER_MINUTE_USD * 100) / 100
        : null,
      case_public: false,
      started_at: new Date(now - s.hoursAgo * 3_600_000).toISOString(),
      scenario: s.scenario,
      objective: s.objective,
      pain: s.pain ?? null,
      questions: s.questions ?? null,
      agreement: s.agreement ?? null,
      next_step: s.next_step ?? null,
      answered: status === 'done' ? true : status === 'failed' ? false : null,
      interest: s.interest ?? null,
      outcome: s.outcome ?? null,
      case_candidate: !!s.case,
      case_authorization: null,
      phone: s.phone,
      contact: { name: s.name, company: s.company, conversations: null },
    };
  });
  // Newest first, like the page's own query.
  return calls.sort((a, b) => b.started_at.localeCompare(a.started_at));
}
