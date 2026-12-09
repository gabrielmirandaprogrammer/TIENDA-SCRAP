-- =====================================================================
-- Importa-Ya: comentarios de productos y sincronizacion de usuarios
-- Ejecutar en el SQL Editor de Supabase. Es idempotente.
--
-- El esquema real ya tiene public.usuarios (id uuid = auth.users.id) y
-- pedidos.usuario_id con FK a public.usuarios. Por eso el pedido fallaba:
-- el pago insertaba un usuario_id que no existia en public.usuarios y la
-- llave foranea rechazaba el insert.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Sincroniza auth.users -> public.usuarios
-- Sin esto, cualquier pedido de un usuario nuevo viola la FK.
-- ---------------------------------------------------------------------
create or replace function public.sincronizar_usuario()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.usuarios (id, nombres, apellidos, correo, telefono)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'nombre', ''), split_part(new.email, '@', 1)),
    nullif(new.raw_user_meta_data ->> 'apellidos', ''),
    new.email,
    nullif(new.raw_user_meta_data ->> 'telefono', '')
  )
  on conflict (id) do update
    set correo = excluded.correo,
        nombres = coalesce(nullif(public.usuarios.nombres, ''), excluded.nombres);
  return new;
end
$$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function public.sincronizar_usuario();

-- Usuarios que ya existen en auth y no tienen fila en public.usuarios.
insert into public.usuarios (id, nombres, apellidos, correo, telefono)
select
  u.id,
  coalesce(nullif(u.raw_user_meta_data ->> 'nombre', ''), split_part(u.email, '@', 1)),
  nullif(u.raw_user_meta_data ->> 'apellidos', ''),
  u.email,
  nullif(u.raw_user_meta_data ->> 'telefono', '')
from auth.users u
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Comentarios de productos
-- ---------------------------------------------------------------------
create table if not exists public.comentarios (
  id bigint generated always as identity primary key,
  producto_id bigint not null references public.productos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  nombre text not null,
  contenido text not null check (char_length(contenido) between 2 and 2000),
  creado timestamptz not null default now()
);

create index if not exists comentarios_producto_idx
  on public.comentarios (producto_id);

alter table public.comentarios enable row level security;

drop policy if exists comentarios_lectura on public.comentarios;
create policy comentarios_lectura on public.comentarios
  for select to anon, authenticated
  using (true);

drop policy if exists comentarios_insertar on public.comentarios;
create policy comentarios_insertar on public.comentarios
  for insert to authenticated
  with check (usuario_id = auth.uid());

drop policy if exists comentarios_borrar on public.comentarios;
create policy comentarios_borrar on public.comentarios
  for delete to authenticated
  using (usuario_id = auth.uid());

-- ---------------------------------------------------------------------
-- 3. Rol admin (cambia el correo si hace falta)
-- ---------------------------------------------------------------------
update public.usuarios
set rol = 'admin'
where id = (select id from auth.users where email = 'gabriel.miranda.programmer@gmail.com');
