-- Lista del personal del hospital: quién puede registrarse en la plataforma (por cédula).
-- Se llena con herramientas/personal/generar_sql_personas.py a partir de la base unificada
-- (personal-unificado-<fecha>.csv); ese SQL con datos personales NO va al repositorio.
-- La cuenta (clave, rol) sigue en `usuarios`; aquí solo los datos laborales.
-- Portable a SQL Server: cedula NVARCHAR(15) PRIMARY KEY, demás NVARCHAR, actualizado DATETIME2.
CREATE TABLE personas (
  cedula      TEXT PRIMARY KEY,           -- solo dígitos, guardada como texto
  nombre      TEXT NOT NULL,
  area        TEXT NOT NULL DEFAULT '',   -- Asistencial / Administrativo / Logístico / Gerencial
  cargo       TEXT NOT NULL DEFAULT '',
  perfil      TEXT NOT NULL DEFAULT '',
  proceso     TEXT NOT NULL DEFAULT '',
  entidad     TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
