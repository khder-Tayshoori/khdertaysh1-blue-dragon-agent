"""Create a plaintext .bdnotes file from selected, trusted documents on this device."""
import argparse
import json
import os
from pathlib import Path
from zipfile import ZipFile

MAX_BYTES = 2_000_000


def sections(path):
    """Yield labeled text only. No macro execution, formula calculation or OCR."""
    name = path.name
    kind = path.suffix.lower()
    if not path.is_file() or path.stat().st_size > 15_000_000:
        raise ValueError(f"{name} must be a file up to 15 MB")
    if kind in {".docx", ".xlsx"}:
        with ZipFile(path) as archive:
            members = archive.infolist()
            if len(members) > 1500 or sum(i.file_size for i in members) > 60_000_000:
                raise ValueError(f"{name} is too large when unpacked")
    if kind == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(path)
        if reader.is_encrypted or len(reader.pages) > 300:
            raise ValueError("Select unencrypted PDFs up to 300 pages")
        for i, page in enumerate(reader.pages, 1):
            yield f"{name} · page {i}", page.extract_text() or ""
    elif kind == ".docx":
        from docx import Document
        doc = Document(path)
        for i, para in enumerate(doc.paragraphs, 1):
            yield f"{name} · paragraph {i}", para.text
        for i, table in enumerate(doc.tables, 1):
            for j, row in enumerate(table.rows, 1):
                yield f"{name} · table {i} row {j}", " | ".join(cell.text for cell in row.cells)
    elif kind == ".xlsx":
        from openpyxl import load_workbook
        book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
        try:
            for sheet in book.worksheets:
                if sheet.sheet_state != "visible":
                    continue
                if (sheet.max_column or 0) > 128 or (sheet.max_row or 0) > 10000:
                    raise ValueError("Choose sheets with at most 128 columns and 10,000 rows")
                for i, row in enumerate(sheet.iter_rows(values_only=True), 1):
                    if i > 10000 or len(row) > 128:
                        raise ValueError("Sheet exceeds row or column limit")
                    yield f"{name} · {sheet.title} · row {i}", " | ".join(
                        f"{j}={v}" for j, v in enumerate(row, 1) if v is not None)
        finally:
            book.close()
    elif kind in {".txt", ".md", ".csv"}:
        yield name, path.read_text(encoding="utf-8-sig")
    else:
        raise ValueError(f"Unsupported document type {kind}")


def build(paths, target):
    if target.suffix.lower() != ".bdnotes" or not 1 <= len(paths) <= 20:
        raise ValueError("Choose 1–20 inputs and a new .bdnotes output")
    entries, size, chunks = [], 2, 0
    for path in paths:
        before = len(entries)
        for label, text in sections(path):
            if not text.strip():
                continue
            item = json.dumps({"label":label, "text":text.strip()}, ensure_ascii=False).encode("utf-8")
            size += len(item) + 1
            chunks += (len(text.strip()) + 714) // 715
            if size > MAX_BYTES or len(entries) >= 2000 or chunks > 2500:
                raise ValueError("Index too large. Split the selected documents.")
            entries.append(item)
        if before == len(entries):
            raise ValueError(f"No extractable text in {path.name}. Scanned pages may require OCR.")
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(b"[" + b",".join(entries) + b"]")
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    return len(entries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("-o", "--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        count = build(args.files, args.output)
    except (ValueError, OSError, ImportError) as error:
        parser.error(str(error))
    print(f"Wrote {count} source sections. Keep this unencrypted index private.")
