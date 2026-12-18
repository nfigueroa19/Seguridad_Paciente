-- Anuncios para todo el personal (los crean admin y editor desde la sección Anuncios).
-- Un anuncio se muestra como ventana (carrusel de ventanas) o como banner (franja bajo la barra superior).
-- Por defecto es para todos; si tiene filas en anuncio_grupos, solo lo ven las personas de esos grupos (igual que curso_grupos).
-- desde / hasta: 'YYYY-MM-DDTHH:MM' en hora de Colombia (el servidor compara con su propio reloj, no con el del navegador). NULL = sin límite.
-- anuncios_vistos: quién ya lo cerró (una fila por persona y anuncio). Sirve solo para no volver a mostrarlo; no hay pantalla de indicadores.
-- usuario_id sin llave foránea a propósito (igual que `encuestas`). Portable a SQL Server: tipos simples.
CREATE TABLE IF NOT EXISTS anuncios (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo        TEXT    NOT NULL,                     -- texto plano (listas, auditoría, lectores de pantalla)
  titulo_html   TEXT,                                 -- el mismo título con formato (limpio); NULL = solo texto
  cuerpo        TEXT    NOT NULL,
  tipo          TEXT    NOT NULL DEFAULT 'info',      -- info | novedad | mantenimiento | importante
  formato       TEXT    NOT NULL DEFAULT 'ventana',   -- ventana | banner
  cerrable      INTEGER NOT NULL DEFAULT 1,           -- banner: 0 = no se puede cerrar mientras esté vigente
  boton_texto   TEXT,
  boton_enlace  TEXT,
  desde         TEXT,
  hasta         TEXT,
  activo        INTEGER NOT NULL DEFAULT 1,
  orden         INTEGER NOT NULL DEFAULT 0,
  creado_por    INTEGER,
  creado        TEXT    NOT NULL DEFAULT (datetime('now')),
  actualizado   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS anuncio_grupos (
  anuncio_id INTEGER NOT NULL REFERENCES anuncios(id) ON DELETE CASCADE,
  grupo_id   INTEGER NOT NULL REFERENCES grupos(id),
  PRIMARY KEY (anuncio_id, grupo_id)
);

CREATE TABLE IF NOT EXISTS anuncios_vistos (
  anuncio_id INTEGER NOT NULL REFERENCES anuncios(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL,
  creado     TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (anuncio_id, usuario_id)
);
CREATE INDEX IF NOT EXISTS idx_anuncios_vistos_usuario ON anuncios_vistos (usuario_id);
