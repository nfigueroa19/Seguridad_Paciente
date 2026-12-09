-- Resultados de las actividades: un renglón por actividad y por intento (nunca se sobrescribe).
-- Con todos los intentos guardados se puede calcular después el mejor, el último o el promedio.
-- origen: 'presentacion' (clave = modulo-N), 'detecta' (clave = id del escenario), 'simula' (clave = neumonia-cero).
-- actividad: 'retos', un juego de la presentación ('ruleta', 'bingo'...) o 'escenario'.
-- Portable a SQL Server: solo tipos simples.
CREATE TABLE progreso_intentos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
  origen      TEXT    NOT NULL,
  clave       TEXT    NOT NULL,
  actividad   TEXT    NOT NULL,
  puntaje     INTEGER NOT NULL,
  puntaje_max INTEGER NOT NULL,
  detalle     TEXT,
  creado      TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_progreso_usuario ON progreso_intentos(usuario_id, origen, clave);
