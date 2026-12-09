import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH || "/",
  // El Site URL del proyecto Supabase es http://localhost:3000, así que el
  // retorno del login con Google apunta ahí. El servidor de desarrollo debe
  // escuchar en ese puerto para recibir el token.
  server: { port: 3000, strictPort: true },
});