-- Cursos obligatorios para todo el personal e historial de asignaciones.
-- obligatorio = 1: el curso lo ve todo el personal (también quien se registre después) sin asignarlo uno por uno.
-- El historial guarda cada vez que se agrega o se quita un curso a una persona; curso_id NO lleva clave foránea
-- ni cascada a propósito, para que el registro sobreviva si el curso se borra (se guarda también su título).
-- Portable a SQL Server: solo tipos simples.
ALTER TABLE cursos ADD COLUMN obligatorio INTEGER NOT NULL DEFAULT 0;

CREATE TABLE curso_asignaciones_historial (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
  curso_id     TEXT    NOT NULL,
  curso_titulo TEXT    NOT NULL,
  accion       TEXT    NOT NULL CHECK (accion IN ('agregar', 'quitar')),
  por          INTEGER REFERENCES usuarios(id),
  fecha        TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_asig_hist_usuario ON curso_asignaciones_historial(usuario_id, id);
