-- Grupos (los elige la persona al registrarse) y asignación de cursos por persona.
-- Se crean ahora para que el Panel Admin ya pueda mostrarlos; se llenan en las fases A y B
-- de la tarea 10 (registro por cédula y asignación de cursos).
-- Portable a SQL Server: solo tipos simples.
CREATE TABLE grupos (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT    NOT NULL UNIQUE,
  orden  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO grupos (nombre, orden) VALUES
  ('Médico especialista', 1),
  ('Médico general', 2),
  ('Enfermería profesional', 3),
  ('Auxiliar de enfermería', 4),
  ('Farmacia', 5),
  ('Terapias y rehabilitación', 6),
  ('Psicosocial y nutrición', 7),
  ('Apoyo diagnóstico', 8),
  ('Instrumentación y esterilización', 9),
  ('Vigilancia', 10),
  ('Servicios generales y logística', 11),
  ('Administrativo', 12);

ALTER TABLE usuarios ADD COLUMN grupo_id INTEGER REFERENCES grupos(id);

CREATE TABLE curso_asignaciones (
  usuario_id   INTEGER NOT NULL REFERENCES usuarios(id),
  curso_id     TEXT    NOT NULL REFERENCES cursos(id) ON DELETE CASCADE,
  asignado_por INTEGER REFERENCES usuarios(id),
  fecha        TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usuario_id, curso_id)
);
