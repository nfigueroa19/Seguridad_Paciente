-- Indicadores de Inicio: cursos aprobados, pendientes, por reforzar y última actividad.
UPDATE textos_sitio SET valor='Cursos aprobados' WHERE clave='inicio.indicador1' AND valor='Curso';
UPDATE textos_sitio SET valor='Cursos pendientes' WHERE clave='inicio.indicador2' AND valor='Juegos jugados';
UPDATE textos_sitio SET valor='Por reforzar' WHERE clave='inicio.indicador3' AND valor='Necesidades de refuerzo';
INSERT INTO textos_sitio (clave, valor, descripcion) VALUES ('inicio.indicador4', 'Última actividad', 'Inicio · Indicador 4') ON CONFLICT(clave) DO NOTHING;
