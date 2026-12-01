"""Unifica las listas del personal en una sola base para la tabla `personas` (Cloudflare D1).

Fuentes (en la carpeta datos-personal/ de la raíz, ignorada por git porque traen datos personales):
  - PersonalHSLV.xlsx                          lista de octubre 2026 (la más reciente; manda)
  - Personal Induccion2026 - <fecha>.xlsx      export de Supabase del proyecto Inducción
                                               (roster de RR. HH. de agosto + autorregistro)

Columnas de salida: cedula, nombre, area, cargo, perfil, proceso, entidad.
No se importan correo, teléfono, bloque ni contrato. El grupo (para asignar cursos) lo elige
cada persona al registrarse, de una lista desplegable (hoja `grupos`).

Reglas (ver la nota propuesta-personal-cursos-por-perfil-y-certificados en la bóveda):
  1. Los datos laborales salen de octubre; Supabase solo rellena lo que falte.
  2. Personas de octubre sin cédula: se buscan por nombre exacto en el autorregistro.
  3. Todo lo que está en Supabase y no en octubre también entra (decisión del usuario,
     2026-11-30): roster de agosto y autorregistro. Si el nombre ya está en octubre con otra
     cédula, ese registro se descarta y queda la cédula de octubre.
  4. Solo va a la hoja de revisión quien no tiene cédula en ninguna fuente: sin cédula no
     puede iniciar sesión.

Uso (desde la raíz del proyecto):
  python -I -X utf8 herramientas/personal/unificar_personal.py
"""
import collections
import csv
import datetime
import glob
import re
import sys
import unicodedata

import openpyxl
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

HOY = datetime.date.today().isoformat()
CARPETA = "datos-personal/"   # fuentes y salidas (carpeta ignorada por git)
SALIDA = f"{CARPETA}personal-unificado-{HOY}"
COLS = ["cedula", "nombre", "area", "cargo", "perfil", "proceso", "entidad"]

# Opciones de la lista desplegable del registro. Las valida Seguridad del Paciente.
GRUPOS = [
    "Médico especialista", "Médico general", "Enfermería profesional", "Auxiliar de enfermería",
    "Farmacia", "Terapias y rehabilitación", "Psicosocial y nutrición", "Apoyo diagnóstico",
    "Instrumentación y esterilización", "Vigilancia", "Servicios generales y logística", "Administrativo",
]


def clave(s):
    """Forma de comparar: sin tildes, minúsculas, espacios simples."""
    s = str(s or "").replace("\xa0", " ")
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s).strip().lower()


def limpio(v):
    if v is None:
        return ""
    s = re.sub(r"\s+", " ", str(v).replace("\xa0", " ")).strip()
    return "" if clave(s) in ("sin dato", "none", "n/a", "na", "-") else s


def cedula(v):
    if v is None or v == "":
        return ""
    if isinstance(v, float):
        v = int(v)
    return re.sub(r"\D", "", str(v))


def leer(ruta):
    ws = openpyxl.load_workbook(ruta, read_only=True, data_only=True).worksheets[0]
    filas = [f for f in ws.iter_rows(values_only=True) if any(x is not None for x in f)]
    enc = [clave(x) for x in filas[0]]
    return [dict(zip(enc, f)) for f in filas[1:]]


# --- Normalización de valores de catálogo -------------------------------------------------
ERRATAS = {"terapeuta respitatorio": "terapeuta respiratorio"}
AREAS = {"asistencial": "Asistencial", "administrativo": "Administrativo",
         "logistico": "Logístico", "gerencial": "Gerencial"}
# Alias evidentes de la misma entidad. Los dudosos (p. ej. variantes de "Meintegral") NO se unen.
ENTIDADES = {
    "asomed-asociacion sindical de medicos del cauca": "ASOMED",
    "asociacion sindical de anestesiologos del cauca asanesca": "ASANESCA",
    "sindesca-sindicato de medicos especialistas del cauca": "SINDESCA",
}


def con_tildes(s):
    return sum(1 for c in s if ord(c) > 127)


class Catalogo:
    """Elige una sola escritura por valor: la más usada, desempatando por la que lleva tildes."""

    def __init__(self):
        self.conteo = collections.defaultdict(collections.Counter)

    def ver(self, v):
        v = limpio(v)
        if v:
            self.conteo[ERRATAS.get(clave(v), clave(v))][v] += 1

    def canon(self, v):
        v = limpio(v)
        if not v:
            return ""
        k = ERRATAS.get(clave(v), clave(v))
        c = self.conteo.get(k)
        if not c:
            return v
        mejor = max(c.items(), key=lambda kv: (kv[1], con_tildes(kv[0]), kv[0][:1].isupper()))[0]
        if k in ERRATAS.values() and clave(mejor) != k:
            return k.capitalize()
        return mejor[:1].upper() + mejor[1:] if mejor.islower() else mejor


def main():
    oct_ = leer(CARPETA + "PersonalHSLV.xlsx")
    exports = sorted(glob.glob(CARPETA + "Personal Induccion2026 - *.xlsx"))
    if not exports:
        sys.exit("No se encontró el export de Supabase (Personal Induccion2026 - <fecha>.xlsx).")
    sup = leer(exports[-1])

    cats = {k: Catalogo() for k in ("cargo", "perfil", "proceso", "entidad")}
    for r in oct_ + sup:
        for k in cats:
            cats[k].ver(r.get(k))

    S = {cedula(r["cedula"]): r for r in sup if cedula(r["cedula"])}
    por_nombre_sup = collections.defaultdict(list)
    for c, r in S.items():
        por_nombre_sup[clave(r["nombre completo"])].append(c)
    nombres_oct = {clave(r["nombre"]) for r in oct_}

    personas, revision = {}, []
    origen = collections.Counter()

    def dato(base, extra, k):
        return limpio(base.get(k)) or limpio(extra.get(k))

    def agregar(ced, base, extra, de_donde):
        ent = dato(base, extra, "entidad")
        personas[ced] = {
            "cedula": ced,
            "nombre": limpio(base.get("nombre")) or limpio(extra.get("nombre completo")),
            "area": AREAS.get(clave(base.get("area")), "") or AREAS.get(clave(extra.get("area")), ""),
            "cargo": cats["cargo"].canon(dato(base, extra, "cargo")),
            "perfil": cats["perfil"].canon(dato(base, extra, "perfil")),
            "proceso": cats["proceso"].canon(dato(base, extra, "proceso")),
            "entidad": ENTIDADES.get(clave(ent), cats["entidad"].canon(ent)),
        }
        origen[de_donde] += 1

    def a_revision(motivo, ced, nombre, r, de_donde):
        revision.append({"motivo": motivo, "cedula": ced, "nombre": limpio(nombre), "cargo": limpio(r.get("cargo")),
                         "proceso": limpio(r.get("proceso")), "entidad": limpio(r.get("entidad")),
                         "origen": de_donde})

    # 1. Octubre manda.
    for r in oct_:
        ced = cedula(r["cedula"])
        if not ced:
            cands = por_nombre_sup.get(clave(r["nombre"]), [])
            if len(cands) == 1 and cands[0] not in personas:
                agregar(cands[0], r, S[cands[0]], "octubre, cédula tomada del autorregistro")
            else:
                a_revision("Sin cédula en la lista de octubre y no se halló en Supabase", "", r["nombre"], r, "octubre")
            continue
        if ced not in personas:   # una cédula repetida en el Excel conserva su primera fila
            agregar(ced, r, S.get(ced, {}), "octubre")

    # 2. Lo que solo está en Supabase.
    for ced, r in S.items():
        if ced in personas:
            continue
        if clave(r["nombre completo"]) in nombres_oct:
            # Misma persona que ya está en octubre con otra cédula: queda la de octubre.
            origen["descartado: mismo nombre que en octubre con otra cédula (queda la de octubre)"] += 1
        elif limpio(r.get("origen")) == "Autorregistro":
            agregar(ced, {}, r, "solo autorregistro (no está en octubre)")
        else:
            agregar(ced, {}, r, "roster de RR. HH. de agosto (no está en octubre)")

    filas = sorted(personas.values(), key=lambda p: p["nombre"])

    # --- Excel ---
    wb = openpyxl.Workbook()
    negrita, fondo = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F4E79")

    def hoja(ws, cols, datos):
        ws.append(cols)
        for c in ws[1]:
            c.font, c.fill = negrita, fondo
        for d in datos:
            ws.append([d.get(c, "") for c in cols])
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        for i, c in enumerate(cols, 1):
            ancho = max([len(str(c))] + [len(str(d.get(c, ""))) for d in datos[:500]])
            ws.column_dimensions[get_column_letter(i)].width = min(max(10, ancho + 2), 60)

    ws = wb.active
    ws.title = "personas"
    hoja(ws, COLS, filas)
    for celda in ws["A"][1:]:
        celda.number_format = "@"   # cédula como texto
    hoja(wb.create_sheet("grupos"), ["grupo"], [{"grupo": g} for g in GRUPOS])
    wr = wb.create_sheet("revision")
    hoja(wr, ["motivo", "cedula", "nombre", "cargo", "proceso", "entidad", "origen"],
         sorted(revision, key=lambda r: (r["motivo"], r["nombre"])))
    for celda in wr["B"][1:]:
        celda.number_format = "@"

    resumen = [
        ("Generado", HOY),
        ("Fuente octubre", "PersonalHSLV.xlsx"),
        ("Fuente Supabase", exports[-1]),
        ("Personas en la base", len(filas)),
    ]
    resumen += [("  " + k, v) for k, v in origen.most_common() if not k.startswith("descartado")]
    resumen += [("No cargados, " + k, v) for k, v in origen.items() if k.startswith("descartado")]
    resumen.append(("Casos en revisión (no cargados)", len(revision)))
    resumen += [("  " + k, v) for k, v in collections.Counter(r["motivo"] for r in revision).most_common()]
    resumen.append(("Sin área", sum(1 for p in filas if not p["area"])))
    ws_r = wb.create_sheet("resumen")
    for f in resumen:
        ws_r.append(list(f))
    ws_r.column_dimensions["A"].width = 95
    ws_r.column_dimensions["B"].width = 45

    wb.save(SALIDA + ".xlsx")
    with open(SALIDA + ".csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS)
        w.writeheader()
        w.writerows(filas)

    for a, b in resumen:
        print(f"{a}: {b}")
    print(f"\nEscrito: {SALIDA}.xlsx y {SALIDA}.csv")


if __name__ == "__main__":
    main()
