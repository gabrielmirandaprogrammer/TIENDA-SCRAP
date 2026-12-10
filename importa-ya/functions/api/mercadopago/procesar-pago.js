// Procesa un pago con tarjeta usando el token que entrega el Payment Brick.
// Requiere MP_ACCESS_TOKEN, SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (solo servidor).

import { enviarCorreo } from "../../_lib/correo.js";
import {
  correoPedidoCreado,
  correoPagoAprobado,
  correoPagoRechazado,
} from "../../_lib/plantillas.js";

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

// Resuelve el usuario dueño del pedido a partir del token de sesión que
// envía el navegador. Si no hay sesión, el pedido queda como invitado.
async function usuarioDelToken(env, accessToken) {
  if (typeof accessToken !== "string" || accessToken.length < 20) return null;

  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!res.ok) return null;
    const datos = await res.json();
    return typeof datos?.id === "string" ? datos.id : null;
  } catch {
    return null;
  }
}

export async function onRequestPost({ request, env }) {
  if (!env.MP_ACCESS_TOKEN || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return Response.json({ error: "variables de servidor no configuradas" }, { status: 500 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "cuerpo invalido" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "cuerpo invalido" }, { status: 400 });
  }

  // Claves del contrato datosEnvio enviado por Carrito y PagoBrick.
  const limitesEnvio = { nombre: 160, correo: 254, telefono: 25,
    departamento: 160, ciudad: 160, direccion: 200,
    complemento: 300, indicaciones: 500 };
  const envio = {};
  for (const [campo, limite] of Object.entries(limitesEnvio)) {
    const valor = body.datosEnvio?.[campo] ?? "";
    if (typeof valor !== "string" || valor.trim().length > limite) {
      return Response.json({ error: `Dato de envío inválido: ${campo}` }, { status: 400 });
    }
    envio[campo] = valor.trim();
  }
  const requeridos = ["nombre", "correo", "telefono", "departamento", "ciudad", "direccion"];
  if (requeridos.some((campo) => !envio[campo]) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envio.correo) ||
      !/^[+0-9 ()-]{7,25}$/.test(envio.telefono) ||
      (envio.telefono.match(/\d/g) || []).length < 7) {
    return Response.json({ error: "Completa y revisa los datos de contacto y envío." }, { status: 400 });
  }
  const direccionEntrega = [envio.direccion, envio.complemento,
    envio.ciudad, envio.departamento].filter(Boolean).join(", ");

  const items = Array.isArray(body.items) ? body.items : [];
  const formData = body.formData || {};

  // La llave de idempotencia la genera el cliente al entrar al paso de
  // pago y la conserva si un fallo de red le obliga a reintentar:
  // MercadoPago devuelve el pago original en vez de cobrar dos veces.
  const idempotencia = typeof body.idempotencyKey === "string" &&
    /^[A-Za-z0-9_-]{1,72}$/.test(body.idempotencyKey)
    ? body.idempotencyKey
    : crypto.randomUUID();

  if (!formData.token) {
    return Response.json({ error: "falta el token de la tarjeta" }, { status: 400 });
  }

  const ids = items.map((i) => Number(i.id)).filter(Number.isFinite);
  if (ids.length === 0) {
    return Response.json({ error: "carrito vacio" }, { status: 400 });
  }

  const headersSb = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  };

  // Precios reales desde la base: el cliente nunca manda montos
  const resProd = await fetch(
    `${env.SUPABASE_URL}/rest/v1/productos?id=in.(${ids.join(",")})&select=id,nombre,precio`,
    { headers: headersSb }
  );
  const productos = await resProd.json();

  const lineas = [];
  for (const item of items) {
    const p = productos.find((x) => x.id === item.id);
    if (!p || !(Number(p.precio) > 0)) continue;
    const cantidad = Math.max(1, Math.min(99, Math.floor(Number(item.cantidad) || 1)));
    lineas.push({
      producto_id: p.id,
      nombre: p.nombre,
      cantidad,
      precio_unitario: Number(p.precio),
      subtotal: Number(p.precio) * cantidad,
    });
  }

  if (lineas.length === 0) {
    return Response.json({ error: "no hay productos validos" }, { status: 400 });
  }

  const total = lineas.reduce((s, l) => s + l.subtotal, 0);
  const origen = new URL(request.url).origin;
  const usuarioId = await usuarioDelToken(env, body.accessToken);

  // 1. Pedido pendiente
  const resPedido = await fetch(`${env.SUPABASE_URL}/rest/v1/pedidos`, {
    method: "POST",
    headers: { ...headersSb, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify([{
      total, estado: "pendiente", metodo_pago: "mercadopago",
      direccion_entrega: direccionEntrega,
      usuario_id: usuarioId,
      datos: { envio },
    }]),
  });

  if (!resPedido.ok) {
    console.error("Supabase rechazo el pedido:", resPedido.status, await resPedido.text());
    return Response.json({ error: "no se pudo registrar el pedido" }, { status: 500 });
  }

  const pedido = (await resPedido.json())[0];

  // 2. Lineas del pedido
  const resDetalles = await fetch(`${env.SUPABASE_URL}/rest/v1/detalle_pedido`, {
    method: "POST",
    headers: { ...headersSb, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(
      lineas.map((l) => ({
        pedido_id: pedido.id,
        producto_id: l.producto_id,
        cantidad: l.cantidad,
        precio_unitario: l.precio_unitario,
        subtotal: l.subtotal,
      }))
    ),
  });

  if (!resDetalles.ok) {
    console.error("Supabase rechazo el detalle:", resDetalles.status, await resDetalles.text());
    await fetch(`${env.SUPABASE_URL}/rest/v1/pedidos?id=eq.${pedido.id}`, {
      method: "DELETE",
      headers: headersSb,
    });
    return Response.json({ error: "no se pudo registrar el detalle del pedido" }, { status: 500 });
  }

  // 3. Correo de pedido recibido. Un fallo de correo no afecta el pago.
  const urlCompras = `${origen}/compras`;
  const correo = correoPedidoCreado({
    pedidoId: pedido.id,
    lineas,
    total,
    nombre: envio.nombre,
    url: urlCompras,
  });
  await enviarCorreo(env, { para: envio.correo, ...correo });

  // 3. Crear el pago con el token de la tarjeta
  const cuerpoPago = {
    transaction_amount: total,
    token: formData.token,
    description: lineas.map((l) => `${l.cantidad}x ${l.nombre}`).join(", ").slice(0, 250),
    installments: Number(formData.installments) || 1,
    payment_method_id: formData.payment_method_id,
    payer: {
      email: formData.payer?.email,
      identification: formData.payer?.identification,
    },
    external_reference: String(pedido.id),
    notification_url: `${origen}/api/mercadopago/webhook`,
  };

  if (formData.issuer_id) cuerpoPago.issuer_id = String(formData.issuer_id);

  const resPago = await fetch("https://api.mercadopago.com/v1/payments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.MP_ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": idempotencia,
    },
    body: JSON.stringify(cuerpoPago),
  });

  const pago = await resPago.json();

  if (!resPago.ok) {
    console.error("MercadoPago rechazo el pago:", resPago.status, JSON.stringify(pago));

    // El pedido no queda "pendiente" para siempre: se marca como error.
    try {
      await fetch(`${env.SUPABASE_URL}/rest/v1/pedidos?id=eq.${encodeURIComponent(pedido.id)}`, {
        method: "PATCH",
        headers: { ...headersSb, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({
          estado: "error",
          datos: {
            envio,
            error_mp: pago?.message || pago?.cause?.[0]?.description || null,
          },
        }),
      });
    } catch (error) {
      console.error("No se pudo marcar el pedido en error:", pedido.id, error);
    }

    const rechazo = correoPagoRechazado({
      pedidoId: pedido.id,
      nombre: envio.nombre,
      url: `${origen}/carrito`,
      detalle: pago?.message || pago?.cause?.[0]?.description || null,
    });
    await enviarCorreo(env, { para: envio.correo, ...rechazo });

    return Response.json(
      {
        error: "no se pudo procesar el pago",
        detalle: pago?.message || pago?.cause?.[0]?.description || null,
      },
      { status: 500 }
    );
  }

  // 4. Persistir el resultado sin depender exclusivamente del webhook.
  // No devolver un error de cobro si MercadoPago ya procesó el pago:
  // el cliente podría reintentarlo y generar un segundo cargo.
  const estadosPedido = {
    approved: "pagado", pending: "pendiente", in_process: "pendiente",
    authorized: "pendiente", rejected: "rechazado",
    cancelled: "cancelado", refunded: "devuelto",
  };
  try {
    const actualizacion = await fetch(`${env.SUPABASE_URL}/rest/v1/pedidos?id=eq.${encodeURIComponent(pedido.id)}`, {
      method: "PATCH",
      headers: { ...headersSb, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        estado: estadosPedido[pago.status] || pago.status,
        metodo_pago: `mercadopago/${pago.payment_method_id || "desconocido"}`,
        pago_id: String(pago.id), datos: { ...recortePago(pago), envio },
      }),
    });
    if (!actualizacion.ok) {
      throw new Error(`Supabase: ${actualizacion.status}`);
    }
    const actualizados = await actualizacion.json();
    if (!Array.isArray(actualizados) || actualizados.length !== 1) {
      throw new Error("No se actualizó el pedido esperado");
    }
  } catch (error) {
    console.error("Pago procesado; sincronización del pedido pendiente:", pedido.id, pago.id, error);
  }

  const estados = {
    approved: "aprobado",
    pending: "pendiente",
    in_process: "pendiente",
    authorized: "pendiente",
    rejected: "rechazado",
    cancelled: "cancelado",
    refunded: "devuelto",
  };

  // 5. Correo según el resultado del cobro.
  if (pago.status === "approved") {
    const aprobado = correoPagoAprobado({
      pedidoId: pedido.id,
      lineas,
      total,
      nombre: envio.nombre,
      url: urlCompras,
    });
    await enviarCorreo(env, { para: envio.correo, ...aprobado });
  } else if (pago.status === "rejected") {
    const rechazo = correoPagoRechazado({
      pedidoId: pedido.id,
      nombre: envio.nombre,
      url: `${origen}/carrito`,
      detalle: pago.status_detail || null,
    });
    await enviarCorreo(env, { para: envio.correo, ...rechazo });
  }

  return Response.json({
    pedido_id: String(pedido.id),
    pago_id: String(pago.id),
    estado: estados[pago.status] || pago.status,
    estado_mp: pago.status,
    detalle: pago.status_detail,
    mensaje: pago.status_detail,
    tres_ds_url: pago.three_ds_info?.external_resource_url || null,
  });
}