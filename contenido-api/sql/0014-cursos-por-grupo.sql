-- Grupo nuevo y asignación de cursos a grupos completos.
-- Una persona ve un curso si es obligatorio, si se lo asignaron a ella o si se lo asignaron a su grupo.
-- Portable a SQL Server: solo tipos simples.
INSERT INTO grupos (nombre, orden) VALUES ('Administrativos con labores asistenciales', 13);

CREATE TABLE curso_grupos (
  curso_id TEXT    NOT NULL REFERENCES cursos(id) ON DELETE CASCADE,
  grupo_id INTEGER NOT NULL REFERENCES grupos(id),
  PRIMARY KEY (curso_id, grupo_id)
);
