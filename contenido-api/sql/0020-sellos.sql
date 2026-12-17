-- Sellos de «Reto completado» de Detecta: una fila por persona y escenario, creada cuando la persona descarga el sello.
-- Con ella la tarjeta del escenario muestra el sello encima, en cualquier equipo donde entre con su cuenta.
-- El servidor solo la crea si la persona ya tiene al menos un intento guardado de ese escenario (progreso_intentos).
-- Portable a SQL Server: tipos simples.
CREATE TABLE sellos (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  escenario  TEXT    NOT NULL,
  creado     TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usuario_id, escenario)
);
