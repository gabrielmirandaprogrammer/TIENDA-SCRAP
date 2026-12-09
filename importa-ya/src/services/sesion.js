import { useEffect, useState } from "react";
import { supabase } from "./supabase";

// Sesión y rol del usuario en un solo lugar.
// cargando es true hasta saber si hay sesión (y, si la hay, su rol).
export function useSesion() {
  const [estado, setEstado] = useState({
    usuario: null,
    rol: null,
    cargando: true,
  });

  useEffect(() => {
    let activo = true;

    async function resolver(session) {
      const usuario = session?.user ?? null;

      if (!usuario) {
        if (activo) setEstado({ usuario: null, rol: null, cargando: false });
        return;
      }

      const { data: perfil } = await supabase
        .from("perfiles")
        .select("rol")
        .eq("id", usuario.id)
        .maybeSingle();

      if (activo) {
        setEstado({
          usuario,
          rol: perfil?.rol === "admin" ? "admin" : "cliente",
          cargando: false,
        });
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      resolver(session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_evento, session) => {
      resolver(session);
    });

    return () => {
      activo = false;
      subscription.unsubscribe();
    };
  }, []);

  return estado;
}
