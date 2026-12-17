-- Encuesta de satisfacción al descargar el certificado de un curso.
-- Se guarda quién respondió (usuario_id y hora) solo por contingencia; las pantallas y el Excel de admin/editor NO lo muestran.
-- p1 = índice de la opción (única); p2..p6 = JSON con los índices elegidos; p7 y p8 = texto abierto.
-- Las opciones están en app-plataforma/encuesta/preguntas.json (el servidor las usa para validar).
-- usuario_id no es llave foránea a propósito: si se borra una cuenta, la respuesta se conserva.
CREATE TABLE IF NOT EXISTS encuestas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL,
  curso_id   TEXT    NOT NULL,
  creado     TEXT    NOT NULL DEFAULT (datetime('now')),
  fecha      TEXT    NOT NULL DEFAULT (date('now', '-5 hours')),
  p1         INTEGER NOT NULL,
  p2         TEXT    NOT NULL,
  p3         TEXT    NOT NULL,
  p4         TEXT    NOT NULL,
  p5         TEXT    NOT NULL,
  p6         TEXT    NOT NULL,
  p7         TEXT    NOT NULL,
  p8         TEXT    NOT NULL,
  UNIQUE (usuario_id, curso_id)
);
CREATE INDEX IF NOT EXISTS idx_encuestas_curso ON encuestas (curso_id, id);
