// Plantillas de correo. HTML sencillo y compatible con clientes de correo:
// tablas y estilos en línea, sin hojas externas.

const AZUL = "#3483fa";
const TEXTO = "#333333";
const SUAVE = "#777777";

function pesos(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return "";
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(numero);
}

function escapar(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function envoltura({ titulo, cuerpo }) {
  return `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:24px;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:${TEXTO};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;">
      <tr>
        <td style="padding:24px 28px;border-bottom:3px solid #f2e63c;">
          <span style="font-size:20px;font-weight:bold;color:${TEXTO};">Importa<span style="color:#1e9e4a;">-Ya</span></span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 16px;font-size:20px;color:${TEXTO};">${escapar(titulo)}</h1>
          ${cuerpo}
        </td>
      </tr>
      <tr>
        <td style="padding:18px 28px;border-top:1px solid #eeeeee;font-size:12px;color:${SUAVE};">
          Importa-Ya · Instrumentos importados con garantía, factura y envío a todo el país.
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function filasProductos(lineas) {
  if (!Array.isArray(lineas) || !lineas.length) return "";

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;font-size:14px;">
      ${lineas
        .map(
          (linea) => `
        <tr>
          <td style="padding:6px 0;color:${TEXTO};">${escapar(linea.cantidad)} × ${escapar(linea.nombre)}</td>
          <td style="padding:6px 0;text-align:right;color:${SUAVE};white-space:nowrap;">${pesos(linea.subtotal)}</td>
        </tr>`
        )
        .join("")}
    </table>`;
}

function bloqueTotal(total) {
  return `
    <p style="margin:0 0 8px;font-size:16px;font-weight:bold;color:${TEXTO};">
      Total: ${pesos(total)}
    </p>`;
}

function boton(url, texto) {
  return `
    <p style="margin:24px 0 0;">
      <a href="${escapar(url)}" style="display:inline-block;padding:12px 24px;background:${AZUL};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">${escapar(texto)}</a>
    </p>`;
}

export function correoPedidoCreado({ pedidoId, lineas, total, nombre, url }) {
  const titulo = `Recibimos tu pedido #${pedidoId}`;
  const cuerpo = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
      Hola ${escapar(nombre)}, registramos tu pedido y estamos procesando el pago.
    </p>
    ${filasProductos(lineas)}
    ${bloqueTotal(total)}
    <p style="margin:12px 0 0;font-size:13px;color:${SUAVE};">
      Te avisaremos por este medio en cuanto el pago quede confirmado.
    </p>
    ${boton(url, "Ver mis compras")}`;

  return {
    asunto: `Pedido #${pedidoId} recibido - Importa-Ya`,
    html: envoltura({ titulo, cuerpo }),
    texto: `${titulo}\n\nHola ${nombre}, registramos tu pedido.\nTotal: ${pesos(total)}\n\n${url}`,
  };
}

export function correoPagoAprobado({ pedidoId, lineas, total, nombre, url }) {
  const titulo = `Pago confirmado del pedido #${pedidoId}`;
  const cuerpo = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
      Hola ${escapar(nombre)}, tu pago quedó aprobado y el pedido entró en preparación.
    </p>
    ${filasProductos(lineas)}
    ${bloqueTotal(total)}
    <p style="margin:12px 0 0;font-size:13px;color:${SUAVE};">
      El envío tarda entre 30 y 40 días hábiles. Puedes seguir el avance en Mis compras.
    </p>
    ${boton(url, "Seguir mi pedido")}`;

  return {
    asunto: `Pago confirmado - Pedido #${pedidoId} - Importa-Ya`,
    html: envoltura({ titulo, cuerpo }),
    texto: `${titulo}\n\nHola ${nombre}, tu pago quedó aprobado.\nTotal: ${pesos(total)}\n\n${url}`,
  };
}

export function correoPagoRechazado({ pedidoId, nombre, url, detalle }) {
  const titulo = `No pudimos procesar el pago del pedido #${pedidoId}`;
  const cuerpo = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
      Hola ${escapar(nombre)}, el pago no se completó y el pedido no fue cobrado.
    </p>
    ${detalle ? `<p style="margin:0 0 12px;font-size:13px;color:${SUAVE};">Motivo: ${escapar(detalle)}</p>` : ""}
    <p style="margin:0;font-size:14px;line-height:1.5;">
      Puedes volver al carrito e intentar con otro medio de pago.
    </p>
    ${boton(url, "Volver a la tienda")}`;

  return {
    asunto: `Pago no procesado - Pedido #${pedidoId} - Importa-Ya`,
    html: envoltura({ titulo, cuerpo }),
    texto: `${titulo}\n\nHola ${nombre}, el pago no se completó.\n\n${url}`,
  };
}

export function correoBienvenida({ nombre, url }) {
  const titulo = "Bienvenido a Importa-Ya";
  const cuerpo = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
      Hola ${escapar(nombre)}, tu cuenta quedó creada.
    </p>
    <p style="margin:0;font-size:14px;line-height:1.5;">
      Ya puedes guardar tus datos de envío, seguir tus pedidos y comentar los productos que te interesan.
    </p>
    ${boton(url, "Explorar la tienda")}`;

  return {
    asunto: "Bienvenido a Importa-Ya",
    html: envoltura({ titulo, cuerpo }),
    texto: `${titulo}\n\nHola ${nombre}, tu cuenta quedó creada.\n\n${url}`,
  };
}
