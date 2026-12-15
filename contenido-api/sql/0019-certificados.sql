-- Certificados de aprobación emitidos. Cada descarga queda registrada con un código único que se imprime
-- (con un QR) en el PDF; la página pública /verificar/<codigo> compara el papel con este registro.
-- Se guardan los datos del día de la emisión (nombre, cédula, curso y porcentaje), así un cambio posterior no altera lo ya emitido.
-- Se reutiliza el mismo registro mientras el porcentaje no cambie. Portable a SQL Server: tipos simples.
CREATE TABLE certificados (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo       TEXT    NOT NULL UNIQUE,
  usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
  curso_id     TEXT    NOT NULL,
  nombre       TEXT    NOT NULL,
  cedula       TEXT    NOT NULL,
  curso_titulo TEXT    NOT NULL,
  porcentaje   INTEGER NOT NULL,
  emitido      TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_certificados_usuario ON certificados(usuario_id, curso_id);
