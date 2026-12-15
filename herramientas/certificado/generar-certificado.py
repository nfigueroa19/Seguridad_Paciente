"""Prototipo de diseño del certificado de aprobación.

Superpone los datos sobre la plantilla PDF del hospital. Todas las medidas
están en puntos (A4 horizontal, 841.89 x 595.28) y se leen del bloque DISENO,
para repetirlas luego en el navegador (pdf-lib) sin cambiar el aspecto.

Uso:  python generar-certificado.py "NOMBRE" CEDULA "CURSO" PORCENTAJE [AAAA-MM-DD] salida.pdf
"""
import io, sys, datetime
from pathlib import Path
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.lib.colors import HexColor

PLANTILLA = Path(__file__).resolve().parents[2] / "app-plataforma/assets/certificado/plantilla-certificado.pdf"
W, H = 841.89, 595.28
AZUL, VERDE, GRIS = HexColor("#1B2A78"), HexColor("#1E7A34"), HexColor("#4A5560")
MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"]
CX = 421          # eje central del texto
ANCHO = 560       # ancho máximo del bloque de texto

def ajustar(texto, fuente, tam, maximo):
    while stringWidth(texto, fuente, tam) > maximo and tam > 12:
        tam -= 1
    return tam

def partir(texto, fuente, tam, maximo):
    lineas, actual = [], ""
    for p in texto.split():
        prueba = (actual + " " + p).strip()
        if stringWidth(prueba, fuente, tam) <= maximo: actual = prueba
        else: lineas.append(actual); actual = p
    return lineas + [actual]

def cedula_fmt(c):
    c = "".join(ch for ch in str(c) if ch.isdigit())
    return f"{int(c):,}".replace(",", ".") if c else str(c)

def fecha_larga(iso):
    d = datetime.date.fromisoformat(iso)
    return f"{d.day} de {MESES[d.month-1]} de {d.year}"

def capa(nombre, cedula, curso, porcentaje, fecha):
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=(W, H))
    def y(sup): return H - sup               # medidas desde el borde superior
    def centro(t, f, s, col, sup, x=CX):
        c.setFont(f, s); c.setFillColor(col); c.drawCentredString(x, y(sup), t)

    centro("CERTIFICADO DE APROBACIÓN", "Helvetica-Bold", 30, AZUL, 212)
    centro("Se certifica que", "Helvetica", 14, GRIS, 240)

    nom = nombre.upper(); s = ajustar(nom, "Helvetica-Bold", 28, ANCHO)
    centro(nom, "Helvetica-Bold", s, AZUL, 284)
    c.setStrokeColor(VERDE); c.setLineWidth(1.5)
    c.line(CX-ANCHO/2+40, y(296), CX+ANCHO/2-40, y(296))

    centro(f"identificado(a) con cédula de ciudadanía No. {cedula_fmt(cedula)}", "Helvetica", 13, GRIS, 320)
    centro("ha superado satisfactoriamente el curso", "Helvetica", 14, GRIS, 352)

    sup = 388; tam = 25
    lineas = partir(curso.upper(), "Helvetica-Bold", tam, ANCHO)
    while len(lineas) > 2 and tam > 15:      # el nombre del curso ocupa máximo 2 líneas
        tam -= 1; lineas = partir(curso.upper(), "Helvetica-Bold", tam, ANCHO)
    for l in lineas:
        centro(l, "Helvetica-Bold", tam, VERDE, sup); sup += tam + 5

    sup = max(sup + 12, 432)
    centro(f"Puntaje obtenido: {porcentaje}%", "Helvetica-Bold", 15, AZUL, sup)
    centro(f"Fecha de aprobación: {fecha_larga(fecha)}", "Helvetica", 13, GRIS, sup + 24)
    centro("Juntos por una atención más segura", "Helvetica-Oblique", 12, AZUL, 508)

    # El sello de la esquina superior derecha (círculo de la plantilla) se deja vacío a propósito.
    c.save(); buf.seek(0); return buf

def generar(nombre, cedula, curso, porcentaje, fecha, salida):
    base = PdfReader(str(PLANTILLA)).pages[0]
    base.merge_page(PdfReader(capa(nombre, cedula, curso, porcentaje, fecha)).pages[0])
    w = PdfWriter(); w.add_page(base)
    w.add_metadata({"/Title": f"Certificado - {curso}", "/Author": "Hospital Susana López de Valencia E.S.E."})
    with open(salida, "wb") as f: w.write(f)

if __name__ == "__main__":
    n, ced, cur, pct = sys.argv[1:5]
    fecha = sys.argv[5] if len(sys.argv) > 6 else datetime.date.today().isoformat()
    generar(n, ced, cur, pct, fecha, sys.argv[-1])
