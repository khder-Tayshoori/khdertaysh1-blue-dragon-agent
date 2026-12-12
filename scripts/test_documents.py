"""Synthetic file roundtrip for the optional local document importer."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from docx import Document
from openpyxl import Workbook
from reportlab.pdfgen.canvas import Canvas

from prepare_documents import build


def check(folder):
    doc, sheet, pdf, out = [folder / name for name in ("a.docx", "b.xlsx", "c.pdf", "demo.bdnotes")]
    word = Document()
    word.add_paragraph("موعد اجتماع الفريق")
    word.add_table(rows=1, cols=1).cell(0, 0).text = "Decision"
    word.save(doc)
    book = Workbook()
    book.active.append(["Minutes", 42, "=2+2"])
    tab = book.create_sheet("Hidden")
    tab.sheet_state = "hidden"
    tab.append(["omitted"])
    book.save(sheet)
    page = Canvas(str(pdf))
    page.drawString(120, 680, "Friday report")
    page.save()
    assert build([doc, sheet, pdf], out) == 4
    data = json.loads(out.read_bytes())
    assert [x["text"] for x in data] == ["موعد اجتماع الفريق", "Decision", "1=Minutes | 2=42", "Friday report"]
    assert data[-1]["label"].endswith("page 1")
    if os.name == "posix":
        assert out.stat().st_mode & 0o077 == 0
    try:
        build([pdf], out)
    except FileExistsError:
        assert json.loads(out.read_bytes()) == data
    else:
        raise AssertionError("Overwrote an existing index")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        check(Path(tmp))
    print("DOCX, XLSX, PDF, Unicode, source labels and no-overwrite checks passed")
