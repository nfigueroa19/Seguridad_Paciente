-- Barra lateral: el texto bajo «Tu progreso» habla del avance general (no de un solo curso).
-- Solo se cambia si todavía tiene el valor original (no pisa una edición hecha desde el sitio).
UPDATE textos_sitio SET valor = 'Tu avance general aparecerá aquí.'
 WHERE clave = 'barra.progreso.texto' AND valor = 'Tu avance en el curso aparecerá aquí.';
