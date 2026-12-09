import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import { supabase } from "../services/supabase";
import { useSesion } from "../services/sesion";
import "./css/Compras.css";

function formatearPrecioCOP(precio) {
  const valor = Number(precio);
  if (!Number.isFinite(valor)) return "";
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(valor);
}

const ETIQUETAS_ESTADO = {
  pendiente: "Pendiente",
  pagado: "Pagado",
  enviado: "Enviado",
  entregado: "Entregado",
  rechazado: "Rechazado",
  cancelado: "Cancelado",
  devuelto: "Devuelto",
  error: "Error de pago",
};

function fechaPedido(pedido) {
  const cruda = pedido.fecha_pedido || pedido.created_at || pedido.datos?.date_approved || pedido.datos?.date_created;
  if (!cruda) return null;
  const fecha = new Date(cruda);
  if (Number.isNaN(fecha.getTime())) return null;
  return fecha.toLocaleDateString("es-CO", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatearFechaHora(cruda) {
  const fecha = new Date(cruda);
  if (Number.isNaN(fecha.getTime())) return "";
  return fecha.toLocaleString("es-CO", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Compras() {
  const { usuario, cargando: cargandoSesion } = useSesion();
  const [pedidos, setPedidos] = useState([]);
  const [lineasPorPedido, setLineasPorPedido] = useState({});
  const [eventosPorPedido, setEventosPorPedido] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    // Sin sesión no hay nada que consultar: el render muestra la
    // invitación a ingresar antes de mirar el estado de carga.
    if (!usuario) return;

    let activo = true;

    async function cargarPedidos() {
      setCargando(true);
      setError("");

      try {
        const { data: listaPedidos, error: errorPedidos } = await supabase
          .from("pedidos")
          .select("*")
          .eq("usuario_id", usuario.id)
          .order("id", { ascending: false });

        if (errorPedidos) throw errorPedidos;

        const pedidosPropios = listaPedidos ?? [];

        if (!pedidosPropios.length) {
          if (activo) {
            setPedidos([]);
            setLineasPorPedido({});
          }
          return;
        }

        const { data: lineas, error: errorLineas } = await supabase
          .from("detalle_pedido")
          .select("pedido_id, producto_id, cantidad, precio_unitario, subtotal")
          .in("pedido_id", pedidosPropios.map((p) => p.id));

        if (errorLineas) throw errorLineas;

        const idsProducto = [...new Set((lineas ?? []).map((l) => l.producto_id))];
        let nombres = {};

        if (idsProducto.length) {
          const { data: productos } = await supabase
            .from("productos")
            .select("id, nombre, imagen_principal")
            .in("id", idsProducto);

          nombres = Object.fromEntries(
            (productos ?? []).map((p) => [p.id, p])
          );
        }

        if (!activo) return;

        const agrupadas = {};
        for (const linea of lineas ?? []) {
          (agrupadas[linea.pedido_id] ??= []).push({
            ...linea,
            producto: nombres[linea.producto_id] ?? null,
          });
        }

        const { data: eventos } = await supabase
          .from("pedido_eventos")
          .select("pedido_id, estado, descripcion, creado")
          .in("pedido_id", pedidosPropios.map((p) => p.id))
          .order("creado", { ascending: true });

        if (!activo) return;

        const eventosPorPedido = {};
        for (const evento of eventos ?? []) {
          (eventosPorPedido[evento.pedido_id] ??= []).push(evento);
        }

        setPedidos(pedidosPropios);
        setLineasPorPedido(agrupadas);
        setEventosPorPedido(eventosPorPedido);
      } catch (e) {
        console.error("Error cargando pedidos:", e);
        if (activo) setError("No pudimos cargar tus compras. Intenta nuevamente.");
      } finally {
        if (activo) setCargando(false);
      }
    }

    cargarPedidos();

    return () => {
      activo = false;
    };
  }, [usuario]);

  if (cargandoSesion) {
    return (
      <>
        <Navbar />
        <main className="compras-page">
          <p className="compras-mensaje" role="status">Cargando...</p>
        </main>
        <Footer />
      </>
    );
  }

  if (!usuario) {
    return (
      <>
        <Navbar />
        <main className="compras-page">
          <div className="compras-mensaje">
            <h1>Inicia sesión para ver tus compras</h1>
            <p>Aquí aparecerán tus pedidos actuales y tus compras realizadas.</p>
            <Link to="/Login" className="compras-boton">Ingresar</Link>
          </div>
        </main>
        <Footer />
      </>
    );
  }

  const enCurso = pedidos.filter((p) => ["pendiente", "enviado"].includes(p.estado));
  const realizadas = pedidos.filter((p) => ["pagado", "entregado"].includes(p.estado));
  const otros = pedidos.filter((p) => !enCurso.includes(p) && !realizadas.includes(p));

  const renderPedido = (pedido) => {
    const lineas = lineasPorPedido[pedido.id] ?? [];
    const eventos = eventosPorPedido[pedido.id] ?? [];
    const fecha = fechaPedido(pedido);

    return (
      <article className="compras-pedido" key={pedido.id}>
        <header className="compras-pedido-cabecera">
          <div>
            <strong>Pedido #{pedido.id}</strong>
            {fecha && <span className="compras-pedido-fecha">{fecha}</span>}
          </div>
          <span className={`compras-estado compras-estado-${pedido.estado}`}>
            {ETIQUETAS_ESTADO[pedido.estado] ?? pedido.estado}
          </span>
        </header>

        <ul className="compras-pedido-items">
          {lineas.map((linea, indice) => (
            <li key={indice}>
              {linea.producto?.imagen_principal && (
                <img src={linea.producto.imagen_principal} alt="" loading="lazy" />
              )}
              <span className="compras-item-nombre">
                {linea.cantidad} × {linea.producto?.nombre ?? `Producto #${linea.producto_id}`}
              </span>
              <span className="compras-item-precio">{formatearPrecioCOP(linea.subtotal)}</span>
            </li>
          ))}
        </ul>

        <footer className="compras-pedido-pie">
          {pedido.direccion_entrega && (
            <span className="compras-pedido-direccion">
              Entrega: {pedido.direccion_entrega}
            </span>
          )}
          <strong>Total: {formatearPrecioCOP(pedido.total)}</strong>
        </footer>

        {eventos.length > 0 && (
          <section className="compras-rastreo" aria-label={`Rastreo del pedido ${pedido.id}`}>
            <h3>Rastreo</h3>
            <ol className="compras-rastreo-lista">
              {eventos.map((evento, indice) => (
                <li key={indice} className={indice === eventos.length - 1 ? "actual" : ""}>
                  <span className="compras-rastreo-punto" aria-hidden="true" />
                  <div>
                    <strong>{evento.descripcion}</strong>
                    <span className="compras-rastreo-fecha">
                      {formatearFechaHora(evento.creado)}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </article>
    );
  };

  return (
    <>
      <Navbar />

      <main className="compras-page">
        <div className="compras-shell">
          <h1>Mis compras</h1>

          {cargando ? (
            <p className="compras-mensaje" role="status">Cargando tus pedidos...</p>
          ) : error ? (
            <p className="compras-mensaje" role="alert">{error}</p>
          ) : pedidos.length === 0 ? (
            <div className="compras-mensaje">
              <p>Todavía no tienes pedidos.</p>
              <Link to="/" className="compras-boton">Ver productos</Link>
            </div>
          ) : (
            <>
              {enCurso.length > 0 && (
                <section aria-label="Pedidos actuales">
                  <h2>Pedidos actuales</h2>
                  {enCurso.map(renderPedido)}
                </section>
              )}

              {realizadas.length > 0 && (
                <section aria-label="Compras realizadas">
                  <h2>Compras realizadas</h2>
                  {realizadas.map(renderPedido)}
                </section>
              )}

              {otros.length > 0 && (
                <section aria-label="Otros pedidos">
                  <h2>Otros pedidos</h2>
                  {otros.map(renderPedido)}
                </section>
              )}
            </>
          )}
        </div>
      </main>

      <Footer />
    </>
  );
}

export default Compras;
