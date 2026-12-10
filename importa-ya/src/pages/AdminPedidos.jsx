import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import { supabase } from "../services/supabase";
import { useSesion } from "../services/sesion";
import "./css/AdminPedidos.css";

function formatearPrecioCOP(precio) {
  const valor = Number(precio);
  if (!Number.isFinite(valor)) return "";
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(valor);
}

const ESTADOS = [
  "pendiente",
  "pagado",
  "enviado",
  "entregado",
  "rechazado",
  "cancelado",
  "devuelto",
  "error",
];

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

function AdminPedidos() {
  const { usuario, rol, cargando: cargandoSesion } = useSesion();
  const [pedidos, setPedidos] = useState([]);
  const [lineasPorPedido, setLineasPorPedido] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(null);
  const [novedades, setNovedades] = useState({});
  const [guardandoNovedad, setGuardandoNovedad] = useState(null);
  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [busqueda, setBusqueda] = useState("");

  useEffect(() => {
    // Sin rol admin no se consulta nada: el render muestra el aviso de
    // permisos antes de mirar el estado de carga.
    if (rol !== "admin") return;

    let activo = true;

    async function cargar() {
      setCargando(true);
      setError("");

      try {
        const { data: listaPedidos, error: errorPedidos } = await supabase
          .from("pedidos")
          .select("*")
          .order("id", { ascending: false })
          .limit(200);

        if (errorPedidos) throw errorPedidos;

        const pedidosLista = listaPedidos ?? [];

        if (pedidosLista.length) {
          const { data: lineas, error: errorLineas } = await supabase
            .from("detalle_pedido")
            .select("pedido_id, producto_id, cantidad, precio_unitario, subtotal")
            .in("pedido_id", pedidosLista.map((p) => p.id));

          if (errorLineas) throw errorLineas;

          const idsProducto = [...new Set((lineas ?? []).map((l) => l.producto_id))];
          let productosPorId = {};

          if (idsProducto.length) {
            const { data: productos } = await supabase
              .from("productos")
              .select("id, nombre")
              .in("id", idsProducto);

            productosPorId = Object.fromEntries(
              (productos ?? []).map((p) => [p.id, p.nombre])
            );
          }

          if (!activo) return;

          const agrupadas = {};
          for (const linea of lineas ?? []) {
            (agrupadas[linea.pedido_id] ??= []).push({
              ...linea,
              nombre: productosPorId[linea.producto_id] ?? `Producto #${linea.producto_id}`,
            });
          }

          setLineasPorPedido(agrupadas);
        }

        if (activo) setPedidos(pedidosLista);
      } catch (e) {
        console.error("Error cargando pedidos:", e);
        if (activo) setError("No pudimos cargar los pedidos. Intenta nuevamente.");
      } finally {
        if (activo) setCargando(false);
      }
    }

    cargar();

    return () => {
      activo = false;
    };
  }, [rol]);

  async function cambiarEstado(pedido, nuevoEstado) {
    if (nuevoEstado === pedido.estado) return;

    const anterior = pedido.estado;
    setGuardando(pedido.id);
    setPedidos((actuales) =>
      actuales.map((p) => (p.id === pedido.id ? { ...p, estado: nuevoEstado } : p))
    );

    const { error: errorActualizacion } = await supabase
      .from("pedidos")
      .update({ estado: nuevoEstado })
      .eq("id", pedido.id);

    setGuardando(null);

    if (errorActualizacion) {
      console.error("Error actualizando estado:", errorActualizacion);
      setPedidos((actuales) =>
        actuales.map((p) => (p.id === pedido.id ? { ...p, estado: anterior } : p))
      );
      setError(`No se pudo actualizar el pedido #${pedido.id}.`);
      return;
    }

    // El cambio de estado queda en el rastreo que ve el cliente.
    const { error: errorEvento } = await supabase
      .from("pedido_eventos")
      .insert({
        pedido_id: pedido.id,
        estado: nuevoEstado,
        descripcion: `Estado actualizado a ${ETIQUETAS_ESTADO[nuevoEstado] ?? nuevoEstado}`,
      });

    if (errorEvento) {
      console.error("Error registrando el evento:", errorEvento);
      setError(`El estado se guardó, pero no se pudo registrar en el rastreo del pedido #${pedido.id}.`);
    }
  }

  async function agregarNovedad(pedido) {
    const texto = (novedades[pedido.id] ?? "").trim();
    if (texto.length < 2) return;

    setGuardandoNovedad(pedido.id);
    setError("");

    const { error: errorEvento } = await supabase
      .from("pedido_eventos")
      .insert({
        pedido_id: pedido.id,
        estado: pedido.estado,
        descripcion: texto,
      });

    setGuardandoNovedad(null);

    if (errorEvento) {
      console.error("Error agregando novedad:", errorEvento);
      setError(`No se pudo agregar la novedad al pedido #${pedido.id}.`);
      return;
    }

    setNovedades((actuales) => ({ ...actuales, [pedido.id]: "" }));
  }

  if (cargandoSesion) {
    return (
      <>
        <Navbar />
        <main className="admin-pedidos-page">
          <p className="admin-pedidos-mensaje" role="status">Cargando...</p>
        </main>
        <Footer />
      </>
    );
  }

  if (!usuario || rol !== "admin") {
    return (
      <>
        <Navbar />
        <main className="admin-pedidos-page">
          <div className="admin-pedidos-mensaje">
            <h1>Zona exclusiva del administrador</h1>
            <p>{usuario ? "Tu cuenta no tiene permisos de administración." : "Inicia sesión con la cuenta de administrador."}</p>
            <Link to="/" className="admin-pedidos-boton">Volver a la tienda</Link>
          </div>
        </main>
        <Footer />
      </>
    );
  }

  const pedidosFiltrados = pedidos.filter((pedido) => {
    if (filtroEstado !== "todos" && pedido.estado !== filtroEstado) return false;

    const texto = busqueda.trim().toLowerCase();
    if (!texto) return true;

    const envio = pedido.datos?.envio ?? {};
    return (
      String(pedido.id).includes(texto) ||
      (envio.nombre ?? "").toLowerCase().includes(texto) ||
      (envio.correo ?? "").toLowerCase().includes(texto)
    );
  });

  return (
    <>
      <Navbar />

      <main className="admin-pedidos-page">
        <div className="admin-pedidos-shell">
          <h1>Pedidos</h1>

          {error && (
            <p className="admin-pedidos-mensaje" role="alert">{error}</p>
          )}

          {cargando ? (
            <p className="admin-pedidos-mensaje" role="status">Cargando pedidos...</p>
          ) : pedidos.length === 0 ? (
            <p className="admin-pedidos-mensaje">Todavía no hay pedidos registrados.</p>
          ) : (
            <>
              <div className="admin-pedidos-filtros">
                <label>
                  Estado
                  <select
                    value={filtroEstado}
                    onChange={(e) => setFiltroEstado(e.target.value)}
                  >
                    <option value="todos">Todos ({pedidos.length})</option>
                    {ESTADOS.map((estado) => {
                      const total = pedidos.filter((p) => p.estado === estado).length;
                      return (
                        <option key={estado} value={estado}>
                          {ETIQUETAS_ESTADO[estado]} ({total})
                        </option>
                      );
                    })}
                  </select>
                </label>

                <label>
                  Buscar
                  <input
                    type="search"
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    placeholder="Pedido, nombre o correo"
                  />
                </label>

                <span className="admin-pedidos-resumen">
                  {pedidosFiltrados.length} de {pedidos.length} pedidos
                </span>
              </div>

              {pedidosFiltrados.length === 0 ? (
                <p className="admin-pedidos-mensaje">Ningún pedido coincide con el filtro.</p>
              ) : (
                <div className="admin-pedidos-tabla-envoltura">
                  <table className="admin-pedidos-tabla">
                    <thead>
                      <tr>
                        <th>Pedido</th>
                        <th>Cliente</th>
                        <th>Productos</th>
                        <th>Total</th>
                        <th>Pago</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pedidosFiltrados.map((pedido) => {
                    const envio = pedido.datos?.envio ?? {};
                    const lineas = lineasPorPedido[pedido.id] ?? [];

                    return (
                      <tr key={pedido.id}>
                        <td>
                          <strong>#{pedido.id}</strong>
                          {pedido.pago_id && (
                            <span className="admin-pedidos-detalle">Pago MP: {pedido.pago_id}</span>
                          )}
                        </td>
                        <td>
                          {envio.nombre || "Invitado"}
                          {envio.correo && (
                            <span className="admin-pedidos-detalle">{envio.correo}</span>
                          )}
                          {envio.telefono && (
                            <span className="admin-pedidos-detalle">{envio.telefono}</span>
                          )}
                          {pedido.direccion_entrega && (
                            <span className="admin-pedidos-detalle">{pedido.direccion_entrega}</span>
                          )}
                        </td>
                        <td>
                          <ul className="admin-pedidos-items">
                            {lineas.map((linea, indice) => (
                              <li key={indice}>
                                {linea.cantidad} × {linea.nombre}
                              </li>
                            ))}
                          </ul>
                        </td>
                        <td className="admin-pedidos-total">
                          {formatearPrecioCOP(pedido.total)}
                        </td>
                        <td>
                          <span className="admin-pedidos-detalle">
                            {pedido.metodo_pago ?? "—"}
                          </span>
                        </td>
                        <td>
                          <select
                            className={`admin-pedidos-estado admin-pedidos-estado-${pedido.estado}`}
                            value={pedido.estado}
                            disabled={guardando === pedido.id}
                            onChange={(e) => cambiarEstado(pedido, e.target.value)}
                            aria-label={`Estado del pedido ${pedido.id}`}
                          >
                            {ESTADOS.map((estado) => (
                              <option key={estado} value={estado}>
                                {ETIQUETAS_ESTADO[estado]}
                              </option>
                            ))}
                          </select>

                          <div className="admin-pedidos-novedad">
                            <input
                              type="text"
                              value={novedades[pedido.id] ?? ""}
                              onChange={(e) =>
                                setNovedades((actuales) => ({
                                  ...actuales,
                                  [pedido.id]: e.target.value,
                                }))
                              }
                              placeholder="Novedad de rastreo"
                              aria-label={`Novedad de rastreo del pedido ${pedido.id}`}
                            />
                            <button
                              type="button"
                              disabled={
                                guardandoNovedad === pedido.id ||
                                (novedades[pedido.id] ?? "").trim().length < 2
                              }
                              onClick={() => agregarNovedad(pedido)}
                            >
                              Agregar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      <Footer />
    </>
  );
}

export default AdminPedidos;
