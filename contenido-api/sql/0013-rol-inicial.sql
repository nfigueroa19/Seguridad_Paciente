-- Rol con el que se crea la cuenta cuando esa persona se registra por primera vez.
-- NULL = 'usuario'. Solo lo llena el responsable directamente en la base (nunca desde la interfaz);
-- las cédulas con rol elevado NO van en el código ni en git.
-- Portable a SQL Server: rol_inicial NVARCHAR(20) NULL.
ALTER TABLE personas ADD COLUMN rol_inicial TEXT CHECK (rol_inicial IN ('admin', 'editor', 'usuario'));
