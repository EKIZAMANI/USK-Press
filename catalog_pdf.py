"""Printable catalog matching the current selection and sort order."""
from datetime import date
from io import BytesIO
from pathlib import Path
import os

from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
for name, file in (("Regular", "arial.ttf"), ("Bold", "arialbd.ttf")):
    path = fonts / file
    if path.is_file():
        pdfmetrics.registerFont(TTFont(name, str(path)))
    else:
        pdfmetrics.registerFont(TTFont(name, "Vera.ttf" if name == "Regular" else "VeraBd.ttf"))


def wrap(text, font, size, width):
    lines = []
    line = ""
    for word in str(text).split():
        trial = f"{line} {word}".strip()
        if pdfmetrics.stringWidth(trial, font, size) <= width:
            line = trial
            continue
        if line:
            lines.append(line)
        line = ""
        for char in word:
            if pdfmetrics.stringWidth(line + char, font, size) > width:
                lines.append(line)
                line = ""
            line += char
    return lines + ([line] if line else [])


def amount(row):
    low, high = row.get("min"), row.get("max")
    if not low:
        return "-"
    values = [low, high] if high and high != low else [low]
    return " - ".join(f"{int(v):,}".replace(",", ".") for v in values)


def report(rows, note):
    out = BytesIO()
    width, height = landscape(A4)
    pdf = Canvas(out, pagesize=(width, height), pageCompression=1)
    pdf.setTitle("USK Press - Katalog")
    left = 30
    span = width - 2 * left
    offsets = [0, 38, 292, 450, 555, 606, 708]
    headings = ["No.", "Judul", "Penulis", "Kategori", "Tahun", "ISBN / E-ISBN", "Harga (Rp)"]
    green = "#14543e"

    def label(x, y, text, font="Regular", size=9, color="#203e34"):
        pdf.setFont(font, size)
        pdf.setFillColor(color)
        pdf.drawString(x, y, text)

    def header():
        pdf.drawImage(str(Path(__file__).with_name("usk-press-logo.png")), left, height-52,
                      width=79, height=37, preserveAspectRatio=True, mask="auto")
        label(left+94, height-40, "Katalog", "Bold", 16, green)
        label(width-180, height-41, f"{len(rows):,} entri".replace(",", "."), "Bold", 11, green)
        label(width-91, height-41, date.today().strftime("%d/%m/%Y"))
        y = height-63
        notes = wrap(note, "Regular", 9, span)
        if len(notes) > 5:
            notes = notes[:4] + ["... (rincian filter dipersingkat)"]
        for line in notes:
            label(left, y, line)
            y -= 12
        pdf.setFillColor(green)
        pdf.roundRect(left, y-25, span, 24, 4, fill=1, stroke=0)
        for x, text in zip(offsets, headings):
            label(left+x+6, y-17, text, "Bold", 9, "#ffffff")
        label(left, 19, "USK Press    /    Universitas Syiah Kuala", "Regular", 8, green)
        label(width-94, 19, f"Halaman {pdf.getPageNumber()}", "Bold", 8, green)
        return y-27

    y = header()
    for number, row in enumerate(rows, 1):
        author = row.get("author")
        codes = [row[k] for k in ("isbn", "eisbn") if row.get(k)]
        values = [str(number), row["title"], author if author != row["title"] else None,
                  row["category"], row.get("year"), " ".join(codes), amount(row)]
        cells = []
        for i, (value, start, end) in enumerate(zip(values, offsets, offsets[1:] + [span])):
            font = "Bold" if i == 1 else "Regular"
            size = 8.5 if i >= 5 else 9
            lines = wrap(value or "-", font, size, end-start-10)
            cells.append((left+start+6, lines, font, size))
        while any(cell[1] for cell in cells):
            length = max(len(cell[1]) for cell in cells)
            if y-12-length*11 < 36 and y < height-115:
                pdf.showPage()
                y = header()
            count = min(length, max(1, int((y-48)/11)))
            block = count*11+12
            if number % 2 == 0:
                pdf.setFillColor("#edf6f0")
                pdf.rect(left, y-block, span, block, stroke=0, fill=1)
            for x, lines, font, size in cells:
                for j, line in enumerate(lines[:count]):
                    label(x, y-14-j*11, line, font, size)
                del lines[:count]
            y -= block
    pdf.save()
    out.seek(0)
    return out
