-- =====================================================================
-- Importa-Ya: usuarios, pedidos, rastreo y comentarios
-- Ejecutar en el SQL Editor de Supabase. Es idempotente.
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
-- 2. ¿Es admin? SECURITY DEFINER para leer usuarios sin recursión de RLS.
-- ---------------------------------------------------------------------
create or replace function public.es_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.usuarios
    where id = auth.uid() and rol = 'admin'
  );
$$;

-- ---------------------------------------------------------------------
-- 3. RLS de pedidos y detalle_pedido
-- Sin estas políticas, con RLS activo el cliente recibe cero filas.
-- ---------------------------------------------------------------------
alter table public.pedidos enable row level security;

drop policy if exists pedidos_propios on public.pedidos;
create policy pedidos_propios on public.pedidos
  for select to authenticated
  using (usuario_id = auth.uid() or public.es_admin());

drop policy if exists pedidos_admin_actualiza on public.pedidos;
create policy pedidos_admin_actualiza on public.pedidos
  for update to authenticated
  using (public.es_admin())
  with check (public.es_admin());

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

-- ---------------------------------------------------------------------
-- 4. Rastreo: eventos del pedido
-- ---------------------------------------------------------------------
create table if not exists public.pedido_eventos (
  id bigint generated always as identity primary key,
  pedido_id bigint not null references public.pedidos (id) on delete cascade,
  estado character varying,
  descripcion text not null,
  creado timestamptz not null default now()
);

create index if not exists pedido_eventos_pedido_idx
  on public.pedido_eventos (pedido_id);

alter table public.pedido_eventos enable row level security;

drop policy if exists eventos_propios on public.pedido_eventos;
create policy eventos_propios on public.pedido_eventos
  for select to authenticated
  using (
    exists (
      select 1 from public.pedidos p
      where p.id = pedido_id
        and (p.usuario_id = auth.uid() or public.es_admin())
    )
  );

drop policy if exists eventos_admin_inserta on public.pedido_eventos;
create policy eventos_admin_inserta on public.pedido_eventos
  for insert to authenticated
  with check (public.es_admin());

-- Evento inicial para los pedidos que ya existen.
insert into public.pedido_eventos (pedido_id, estado, descripcion, creado)
select p.id, p.estado, 'Pedido registrado', p.fecha_pedido
from public.pedidos p
where not exists (
  select 1 from public.pedido_eventos e where e.pedido_id = p.id
);

-- ---------------------------------------------------------------------
-- 5. Comentarios de productos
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
  using (usuario_id = auth.uid() or public.es_admin());

-- ---------------------------------------------------------------------
-- 6. Rol admin (cambia el correo si hace falta)
-- ---------------------------------------------------------------------
update public.usuarios
set rol = 'admin'
where id = (select id from auth.users where email = 'gabriel.miranda.programmer@gmail.com');
