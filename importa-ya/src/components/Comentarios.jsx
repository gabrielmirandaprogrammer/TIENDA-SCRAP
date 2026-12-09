import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../services/supabase";
import { useSesion } from "../services/sesion";
import "./css/Comentarios.css";

function formatearFecha(cruda) {
  const fecha = new Date(cruda);
  if (Number.isNaN(fecha.getTime())) return "";
  return fecha.toLocaleDateString("es-CO", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function Comentarios({ productoId }) {
  const { usuario, rol } = useSesion();
  const [comentarios, setComentarios] = useState([]);
  const [texto, setTexto] = useState("");
  const [cargando, setCargando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let activo = true;

    async function cargar() {
      setCargando(true);

      const { data, error: errorConsulta } = await supabase
        .from("comentarios")
        .select("id, usuario_id, nombre, contenido, creado")
        .eq("producto_id", productoId)
        .order("id", { ascending: false })
        .limit(50);

      if (!activo) return;

      if (errorConsulta) {
        console.error("Error cargando comentarios:", errorConsulta);
        setError("No pudimos cargar los comentarios.");
      } else {
        setComentarios(data ?? []);
      }

      setCargando(false);
    }

    cargar();

    return () => {
      activo = false;
    };
  }, [productoId]);

  async function publicar(evento) {
    evento.preventDefault();

    const contenido = texto.trim();
    if (contenido.length < 2 || !usuario) return;

    setEnviando(true);
    setError("");

    const nombre =
      usuario.user_metadata?.nombre?.trim() ||
      usuario.email?.split("@")[0] ||
      "Usuario";

    const { data, error: errorInsercion } = await supabase
      .from("comentarios")
      .insert({
        producto_id: productoId,
        usuario_id: usuario.id,
        nombre,
        contenido,
      })
      .select("id, usuario_id, nombre, contenido, creado");

    setEnviando(false);

    if (errorInsercion) {
      console.error("Error publicando comentario:", errorInsercion);
      setError("No pudimos publicar tu comentario. Intenta nuevamente.");
      return;
    }

    if (data?.[0]) {
      setComentarios((actuales) => [data[0], ...actuales]);
      setTexto("");
    }
  }

  async function borrar(comentario) {
    const { error: errorBorrado } = await supabase
      .from("comentarios")
      .delete()
      .eq("id", comentario.id);

    if (errorBorrado) {
      console.error("Error borrando comentario:", errorBorrado);
      setError("No pudimos borrar el comentario.");
      return;
    }

    setComentarios((actuales) =>
      actuales.filter((c) => c.id !== comentario.id)
    );
  }

  return (
    <section className="comentarios" aria-label="Comentarios del producto">
      <h2>Comentarios</h2>

      {usuario ? (
        <form className="comentarios-form" onSubmit={publicar}>
          <label htmlFor="comentario-nuevo" className="comentarios-label">
            Deja tu comentario
          </label>
          <textarea
            id="comentario-nuevo"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            maxLength={2000}
            rows={3}
            placeholder="Comparte tu experiencia o pregunta sobre este producto"
          />
          <button
            type="submit"
            disabled={enviando || texto.trim().length < 2}
          >
            {enviando ? "Publicando..." : "Publicar"}
          </button>
        </form>
      ) : (
        <p className="comentarios-invitacion">
          <Link to="/Login">Inicia sesión</Link> para dejar un comentario.
        </p>
      )}

      {error && (
        <p className="comentarios-error" role="alert">{error}</p>
      )}

      {cargando ? (
        <p role="status">Cargando comentarios...</p>
      ) : comentarios.length === 0 ? (
        <p className="comentarios-vacio">
          Todavía no hay comentarios. ¡Sé el primero!
        </p>
      ) : (
        <ul className="comentarios-lista">
          {comentarios.map((comentario) => (
            <li key={comentario.id} className="comentarios-item">
              <div className="comentarios-item-cabecera">
                <strong>{comentario.nombre}</strong>
                <span>{formatearFecha(comentario.creado)}</span>
              </div>
              <p>{comentario.contenido}</p>
              {usuario &&
                (comentario.usuario_id === usuario.id || rol === "admin") && (
                  <button
                    type="button"
                    className="comentarios-borrar"
                    onClick={() => borrar(comentario)}
                  >
                    Borrar
                  </button>
                )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default Comentarios;
