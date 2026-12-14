// Arma el paquete de datos del sistema original para el traspaso al CRM.
// Mismo archivo en la prueba local (Node) y en el navegador.
(function (root) {
  const digits = (p) => String(p == null ? '' : p).replace(/\D/g, '');
  const clean = (s) => {
    if (s == null) return null;
    let t = String(s).replace(/\u0000/g, '');
    if (typeof t.toWellFormed === 'function') t = t.toWellFormed();
    return t;
  };
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

  function buildPayload(convs, pipe, details, nowMs) {
    const contacts = [], messages = [], seen = new Set();
    for (const c of convs || []) {
      const phone = digits(c.phone);
      if (!phone || seen.has(phone)) continue;
      seen.add(phone);
      const d = (details && details[c.phone]) || {};
      const msgs = Array.isArray(d.messages) ? d.messages : [];
      let lastAt = 0, firstAt = 0, pi = 0;
      msgs.forEach((m, i) => {
        let at = num(m.created_at);
        if (!at) at = lastAt || num(c.first_at) || num(c.last_msg_at) || nowMs;
        lastAt = Math.max(lastAt, at);
        if (!firstAt) firstAt = at;
        const ext = m.personal ? 'wsp-agent:p:' + (pi++) : 'wsp-agent:' + m.id;
        messages.push({ phone, ext, role: String(m.role || ''), text: clean(m.text), at, i });
      });
      contacts.push({
        phone,
        name: clean((d.contact && d.contact.name) || c.name || null),
        company: null,
        first_at: num(c.first_at) || firstAt || null,
        status: String(c.status || 'ia'),
        paused_until: num(c.ai_paused_until),
        unread: c.status !== 'personal' && c.last_role === 'user' ? 1 : 0,
      });
    }
    const deals = (pipe || []).filter((p) => digits(p.phone)).map((p) => ({
      phone: digits(p.phone),
      nombre: clean(p.nombre), empresa: clean(p.empresa),
      etapa: String(p.etapa || 'nuevo'), prioridad: Number(p.prioridad) || 2,
      origen: clean(p.origen), canal: clean(p.canal),
      primer_contacto: clean(p.primer_contacto), ultimo_contacto: clean(p.ultimo_contacto),
      ultimo_quien: clean(p.ultimo_quien), resumen: clean(p.resumen), nota: clean(p.nota),
      proxima_accion: clean(p.proxima_accion),
      created_at: num(p.created_at), updated_at: num(p.updated_at),
    }));
    return { contacts, messages, deals };
  }

  function buildSql(template, payload, ownerEmail) {
    const json = JSON.stringify(payload);
    if (json.includes('$wsp_data$') || json.includes('$wsp_import$')) {
      throw new Error('los datos contienen una marca reservada');
    }
    if (!/^[^\s'"\\]+@[^\s'"\\]+$/.test(ownerEmail)) throw new Error('correo no válido');
    // Función de reemplazo: un texto con «$&» o «$1» no debe interpretarse.
    return template
      .replace('__DATA__', () => json)
      .replace(/__OWNER_EMAIL__/g, () => ownerEmail);
  }

  root.wspTraspaso = { buildPayload, buildSql };
})(typeof globalThis !== 'undefined' ? globalThis : this);
