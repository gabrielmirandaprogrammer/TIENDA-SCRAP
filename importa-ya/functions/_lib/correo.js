// Envío de correos transaccionales con Resend.
// Requiere RESEND_API_KEY y CORREO_REMITENTE (p. ej. "Importa-Ya <hola@tudominio.com>").
// Si faltan, el envío se omite y se registra en el log: nunca rompe el pago.

const API = "https://api.resend.com/emails";

export function correoConfigurado(env) {
  return Boolean(env.RESEND_API_KEY && env.CORREO_REMITENTE);
}

export async function enviarCorreo(env, { para, asunto, html, texto, responderA }) {
  if (!correoConfigurado(env)) {
    console.warn("Correo omitido (falta RESEND_API_KEY o CORREO_REMITENTE):", asunto);
    return { ok: false, omitido: true };
  }

  if (!para || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) {
    console.warn("Correo omitido (destinatario invalido):", asunto);
    return { ok: false, omitido: true };
  }

  try {
    const res = await fetch(API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.CORREO_REMITENTE,
        to: [para],
        subject: asunto,
        html,
        text: texto,
        ...(responderA ? { reply_to: responderA } : {}),
      }),
    });

    if (!res.ok) {
      const detalle = await res.text();
      console.error("Resend rechazo el correo:", res.status, detalle);
      return { ok: false, status: res.status, detalle: detalle.slice(0, 300) };
    }

    return { ok: true };
  } catch (error) {
    console.error("No se pudo enviar el correo:", error);
    return { ok: false, detalle: String(error).slice(0, 300) };
  }
}
