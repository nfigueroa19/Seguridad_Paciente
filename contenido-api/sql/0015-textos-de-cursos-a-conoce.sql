-- Los textos de los cursos pasan a la sección «Conoce»: una tarjeta por curso, con el título del curso.
-- En los cursos quedan solo los videos y los documentos.
-- La tabla curso_parrafos se conserva (vacía) y sus filas se guardan en curso_parrafos_respaldo.
-- Portable a SQL Server: solo tipos simples; group_concat equivale a STRING_AGG ... WITHIN GROUP (ORDER BY ...).
CREATE TABLE curso_parrafos_respaldo AS SELECT * FROM curso_parrafos;

INSERT INTO tarjetas (zona, orden, icono, titulo, texto, boton, enlace, publicado)
SELECT 'conoce', c.orden, '📘', c.titulo, x.texto, '', '', c.publicado
  FROM cursos c
  JOIN (SELECT curso_id, group_concat(t, '') AS texto
          FROM (SELECT curso_id,
                       CASE WHEN texto LIKE '<p%' THEN texto ELSE '<p>' || texto || '</p>' END AS t
                  FROM curso_parrafos ORDER BY curso_id, orden, id)
         GROUP BY curso_id) x ON x.curso_id = c.id
 ORDER BY c.orden, c.id;

DELETE FROM curso_parrafos;
