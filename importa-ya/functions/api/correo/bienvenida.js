// Envía el correo de bienvenida tras crear la cuenta.
// El cliente manda el token de la sesión recién creada; el correo se
// resuelve en el servidor para no confiar en un destinatario arbitrario.

import { enviarCorreo } from "../../_lib/correo.js";
import { correoBienvenida } from "../../_lib/plantillas.js";

export async function onRequestPost({ request, env }) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return Response.json({ error: "variables de servidor no configuradas" }, { status: 500 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "cuerpo invalido" }, { status: 400 });
  }

  const token = body?.accessToken;
  if (typeof token !== "string" || token.length < 20) {
    return Response.json({ error: "token requerido" }, { status: 400 });
  }

  let usuario;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      return Response.json({ error: "token invalido" }, { status: 401 });
    }
    usuario = await res.json();
  } catch (error) {
    console.error("No se pudo resolver el usuario:", error);
    return Response.json({ error: "no se pudo validar la sesion" }, { status: 500 });
  }

  if (!usuario?.email) {
    return Response.json({ error: "usuario sin correo" }, { status: 400 });
  }

  const nombre =
    usuario.user_metadata?.nombre ||
    usuario.user_metadata?.full_name ||
    usuario.email.split("@")[0];

  const origen = new URL(request.url).origin;
  const plantilla = correoBienvenida({ nombre, url: `${origen}/` });
  const resultado = await enviarCorreo(env, { para: usuario.email, ...plantilla });

  return Response.json({
    enviado: resultado.ok,
    omitido: Boolean(resultado.omitido),
    detalle: resultado.detalle ?? null,
  });
}
