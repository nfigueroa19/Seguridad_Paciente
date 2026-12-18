-- Video introductorio obligatorio: una fila por persona que ya lo vio completo.
-- Con ella la ventana obligatoria no vuelve a abrirse, en cualquier equipo donde entre con su cuenta.
-- El video en sí es la fila de `videos` con id 'introduccion'; si no existe o no está 'listo', no se exige nada.
-- usuario_id sin llave foránea a propósito (igual que `encuestas`). Portable a SQL Server: tipos simples.
CREATE TABLE IF NOT EXISTS video_introduccion_visto (
  usuario_id INTEGER PRIMARY KEY,
  creado     TEXT    NOT NULL DEFAULT (datetime('now'))
);
