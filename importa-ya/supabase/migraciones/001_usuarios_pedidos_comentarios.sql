-- =====================================================================
-- Importa-Ya: usuarios, pedidos del cliente y comentarios
-- Ejecutar en el SQL Editor de Supabase (Dashboard → SQL Editor → New).
-- Es idempotente: se puede correr más de una vez sin romper nada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. PERFILES Y ROLES
-- ---------------------------------------------------------------------
create table if not exists public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  rol text not null default 'cliente' check (rol in ('cliente', 'admin')),
  creado timestamptz not null default now()
);

alter table public.perfiles enable row level security;

-- Crea el perfil automáticamente cuando alguien se registra.
create or replace function public.crear_perfil()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.perfiles (id) values (new.id)
  on conflict (id) do nothing;
  return new;
end
$$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function public.crear_perfil();

-- Perfil para los usuarios que ya existían antes del trigger.
insert into public.perfiles (id)
select id from auth.users
on conflict (id) do nothing;

-- ¿Es admin el usuario autenticado? SECURITY DEFINER: lee perfiles sin
-- pasar por sus políticas (así se evita recursión infinita de RLS).
create or replace function public.es_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.perfiles
    where id = auth.uid() and rol = 'admin'
  );
$$;

drop policy if exists perfiles_propio on public.perfiles;
create policy perfiles_propio on public.perfiles
  for select to authenticated
  using (id = auth.uid() or public.es_admin());

-- ---------------------------------------------------------------------
-- 2. PEDIDOS: dueño del pedido + lectura propia / administración
-- ---------------------------------------------------------------------
alter table public.pedidos
  add column if not exists usuario_id uuid references auth.users (id) on delete set null;

alter table public.pedidos enable row level security;

-- El cliente solo ve sus pedidos; el admin los ve todos.
drop policy if exists pedidos_propios on public.pedidos;
create policy pedidos_propios on public.pedidos
  for select to authenticated
  using (usuario_id = auth.uid() or public.es_admin());

-- Solo el admin puede cambiar el estado (y demás campos) de un pedido.
drop policy if exists pedidos_admin_actualiza on public.pedidos;
create policy pedidos_admin_actualiza on public.pedidos
  for update to authenticated
  using (public.es_admin())
  with check (public.es_admin());

-- Las líneas del pedido siguen la visibilidad de su pedido.
alter table public.detalle_pedido enable row level security;

drop policy if exists detalle_propio on public.detalle_pedido;
create policy detalle_propio on public.detalle_pedido
  for select to authenticated
  using (
    exists (
      select 1 from public.pedidos p
      where p.id = pedido_id
        and (p.usuario_id = auth.uid() or public.es_admin())
    )
  );

-- Nota: las Functions de Cloudflare usan la service_role key, que se
-- salta el RLS, así que crear y actualizar pedidos sigue igual.

-- ---------------------------------------------------------------------
-- 3. COMENTARIOS DE PRODUCTOS
-- Tabla aparte (no dentro de productos): un producto tiene muchos
-- comentarios y cada comentario pertenece a un usuario.
-- ---------------------------------------------------------------------
create table if not exists public.comentarios (
  id bigint generated always as identity primary key,
  producto_id bigint not null references public.productos (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  nombre text not null,
  contenido text not null check (char_length(contenido) between 2 and 2000),
  creado timestamptz not null default now()
);

-- Si productos.id NO es bigint (revísalo en Dashboard → Table Editor),
-- cambia el tipo de producto_id al que corresponda (p. ej. uuid).

create index if not exists comentarios_producto_idx
  on public.comentarios (producto_id);

alter table public.comentarios enable row level security;

-- Cualquiera puede leer comentarios (página pública del producto).
drop policy if exists comentarios_lectura on public.comentarios;
create policy comentarios_lectura on public.comentarios
  for select to anon, authenticated
  using (true);

-- Solo usuarios con sesión comentan, y quedan como dueños del comentario.
drop policy if exists comentarios_insertar on public.comentarios;
create policy comentarios_insertar on public.comentarios
  for insert to authenticated
  with check (usuario_id = auth.uid());

-- Cada quien borra los suyos; el admin puede moderar cualquiera.
drop policy if exists comentarios_borrar on public.comentarios;
create policy comentarios_borrar on public.comentarios
  for delete to authenticated
  using (usuario_id = auth.uid() or public.es_admin());

-- ---------------------------------------------------------------------
-- 4. DARSE ROL DE ADMIN (ajusta el correo y ejecuta esta línea)
-- ---------------------------------------------------------------------
-- update public.perfiles
-- set rol = 'admin'
-- where id = (select id from auth.users where email = 'tu-correo@ejemplo.com');
