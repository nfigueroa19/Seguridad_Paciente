"""Genera el SQL que carga la base unificada del personal en la tabla `personas` de D1.

El SQL contiene datos personales: escríbelo FUERA del repositorio (p. ej. en una carpeta temporal)
y bórralo después de cargarlo.

Uso (desde la raíz del proyecto):
  python -I -X utf8 herramientas/personal/generar_sql_personas.py datos-personal/personal-unificado-<fecha>.csv <salida.sql>
  npx wrangler d1 execute segpaciente-contenido --local  --file <salida.sql>   # prueba
  npx wrangler d1 execute segpaciente-contenido --remote --file <salida.sql>   # producción

Es idempotente: inserta o actualiza por cédula. No borra a nadie que ya esté en la tabla.
"""
import csv
import re
import sys

COLS = ["cedula", "nombre", "area", "cargo", "perfil", "proceso", "entidad"]
LOTE = 100


def q(v):
    return "'" + str(v).replace("'", "''") + "'"


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    entrada, salida = sys.argv[1], sys.argv[2]
    with open(entrada, encoding="utf-8") as f:
        filas = list(csv.DictReader(f))
    if not filas or list(filas[0].keys()) != COLS:
        sys.exit(f"Columnas esperadas: {COLS}")
    vistas = set()
    for r in filas:
        if not re.fullmatch(r"\d{4,15}", r["cedula"]) or not r["nombre"].strip():
            sys.exit(f"Fila inválida (cédula o nombre): fila {filas.index(r) + 2}")
        if r["cedula"] in vistas:
            sys.exit(f"Cédula repetida en la fila {filas.index(r) + 2}")
        vistas.add(r["cedula"])

    with open(salida, "w", encoding="utf-8", newline="\n") as f:
        for i in range(0, len(filas), LOTE):
            valores = ",\n".join("(" + ", ".join(q(r[c].strip()) for c in COLS) + ")" for r in filas[i:i + LOTE])
            f.write(f"INSERT INTO personas ({', '.join(COLS)}) VALUES\n{valores}\n"
                    "ON CONFLICT(cedula) DO UPDATE SET nombre = excluded.nombre, area = excluded.area, "
                    "cargo = excluded.cargo, perfil = excluded.perfil, proceso = excluded.proceso, "
                    "entidad = excluded.entidad, actualizado = datetime('now');\n\n")
    print(f"{len(filas)} personas en {(len(filas) + LOTE - 1) // LOTE} sentencias → {salida}")


if __name__ == "__main__":
    main()
