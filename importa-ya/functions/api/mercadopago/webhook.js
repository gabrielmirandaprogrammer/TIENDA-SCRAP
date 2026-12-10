// Webhook de MercadoPago: recibe notificaciones y actualiza el estado del pedido.
// Siempre consulta el pago directo a la API de MercadoPago; nunca confía en el POST.

import { enviarCorreo } from "../../_lib/correo.js";
import { correoPagoAprobado } from "../../_lib/plantillas.js";

// Solo se guarda lo necesario para auditoría; la respuesta completa de
// MercadoPago incluye datos personales del pagador que no hacen falta.
function recortePago(pago) {
  return {
    id: pago.id ?? null,
    status: pago.status ?? null,
    status_detail: pago.status_detail ?? null,
    payment_method_id: pago.payment_method_id ?? null,
    payment_type_id: pago.payment_type_id ?? null,
    transaction_amount: pago.transaction_amount ?? null,
    installments: pago.installments ?? null,
    date_created: pago.date_created ?? null,
    date_approved: pago.date_approved ?? null,
  };
}

// Verifica la firma x-signature de MercadoPago (HMAC-SHA256 del
// manifiesto id/request-id/ts con el secreto del webhook).
async function firmaValida(request, secret, dataId) {
  const firma = request.headers.get("x-signature");
  const solicitud = request.headers.get("x-request-id");
  if (!firma || !solicitud) return false;

  const partes = Object.fromEntries(
    firma.split(",").map((par) => par.split("=", 2))
  );
  if (!partes.ts || !partes.v1) return false;

  const manifiesto = `id:${dataId};request-id:${solicitud};ts:${partes.ts};`;
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bytes = await crypto.subtle.sign(
    "HMAC",
    clave,
    new TextEncoder().encode(manifiesto)
  );
  const hex = Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return hex === partes.v1;
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  let paymentId = url.searchParams.get("data.id") || url.searchParams.get("id");
  let type = url.searchParams.get("type") || url.searchParams.get("topic");

  if (!paymentId) {
    try {
      const cuerpo = await request.json();
      if (cuerpo?.data?.id) paymentId = String(cuerpo.data.id);
      type = type || cuerpo?.type || cuerpo?.topic;
    } catch {
      /* cuerpo vacio: solo responder ok */
    }
  }

  if (!paymentId || (type && type !== "payment")) {
    return new Response("ok", { status: 200 });
  }

  // Firma obligatoria cuando el secreto está configurado.
  if (env.MP_WEBHOOK_SECRET) {
    try {
      const idFirma = String(paymentId).toLowerCase();
      if (!(await firmaValida(request, env.MP_WEBHOOK_SECRET, idFirma))) {
        return new Response("firma invalida", { status: 401 });
      }
    } catch (error) {
      console.error("No se pudo validar la firma del webhook:", error);
      return new Response("firma invalida", { status: 401 });
    }
  } else {
    console.warn("MP_WEBHOOK_SECRET no configurado: webhook sin validación de firma.");
  }

  const resPago = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` },
  });
  if (!resPago.ok) {
    return new Response("error consultando pago", { status: 500 });
  }
  const pago = await resPago.json();

  const estados = {
    approved: "pagado",
    pending: "pendiente",
    in_process: "pendiente",
    authorized: "pendiente",
    rejected: "rechazado",
    cancelled: "cancelado",
    refunded: "devuelto",
  };

  if (!pago.external_reference) {
    return new Response("ok", { status: 200 });
  }

  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    Prefer: "return=minimal",
  };
  const filtro = `id=eq.${encodeURIComponent(pago.external_reference)}`;

  // Lee el envío guardado antes de actualizar la auditoría del pago.
  const resPedido = await fetch(
    `${env.SUPABASE_URL}/rest/v1/pedidos?${filtro}&select=id,datos`,
    { headers }
  );
  if (!resPedido.ok) {
    return new Response("error consultando pedido", { status: 500 });
  }
  const pedidos = await resPedido.json();
  if (!Array.isArray(pedidos) || !pedidos.length) {
    return new Response("pedido no encontrado", { status: 500 });
  }
  const anteriores = pedidos[0].datos;
  const datosAnteriores = anteriores && typeof anteriores === "object" &&
    !Array.isArray(anteriores) ? anteriores : {};
  const datos = { ...datosAnteriores, ...recortePago(pago) };
  // El envío pertenece al pedido, no a la respuesta bancaria.
  if (Object.prototype.hasOwnProperty.call(datosAnteriores, "envio")) {
    datos.envio = datosAnteriores.envio;
  }

  const resActualizacion = await fetch(`${env.SUPABASE_URL}/rest/v1/pedidos?${filtro}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      estado: estados[pago.status] || pago.status,
      metodo_pago: `mercadopago/${pago.payment_method_id || "desconocido"}`,
      pago_id: String(pago.id),
      datos,
    }),
  });
  if (!resActualizacion.ok) {
    return new Response("error actualizando pedido", { status: 500 });
  }

  // Aviso por correo cuando el pago queda aprobado por esta vía.
  if (pago.status === "approved" && datos.envio?.correo) {
    const origen = new URL(request.url).origin;
    const aviso = correoPagoAprobado({
      pedidoId: pedidos[0].id,
      lineas: [],
      total: pago.transaction_amount,
      nombre: datos.envio.nombre || "cliente",
      url: `${origen}/compras`,
    });
    await enviarCorreo(env, { para: datos.envio.correo, ...aviso });
  }

  return new Response("ok", { status: 200 });
}