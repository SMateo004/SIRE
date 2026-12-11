"""Genera los dos Excel de la demo a partir de la plantilla real (docs/plantillas/plantilla-productos.xlsx).

- importacion-con-errores.xlsx: lo que suele pasar en una primera carga (la fila de ejemplo sin borrar,
  una fila sin ubicación, costo 0, cantidad con decimales, un código repetido, moneda USD, un producto
  que ya existe y vehículos en la columna de compatibilidad). El importador la rechaza y muestra el
  reporte por fila.
  En la hoja Compatibilidad deja las dos filas de ejemplo, un código que no está en Productos y un
  rango de años al revés.
- importacion-corregida.xlsx: las mismas filas buenas, sin los errores, con sus vehículos en la hoja
  Compatibilidad (PD-14). Se aplica.

Cambian las hojas Productos y Compatibilidad; el resto de la plantilla queda igual. Los datos son
ficticios.
Uso, desde la raíz del repositorio: python docs/demo/generar-excel-demo.py
"""
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = ROOT / 'docs/plantillas/plantilla-productos.xlsx'
OUT = ROOT / 'docs/demo'
SHEET = 'xl/worksheets/sheet2.xml'  # Productos
COMPAT_SHEET = 'xl/worksheets/sheet3.xml'  # Compatibilidad
NOTE = 'Dato ficticio de demostración'

# Código interno, OEM, proveedor, nombre, marca, categoría, compatibilidad, ubicación, cantidad,
# costo, moneda, notas. Marcas y categorías del seed de demostración, más una marca, una categoría y
# dos ubicaciones nuevas, para que el reporte pida aceptarlas.
GOOD = [
    ['IMP-001', '90915-YZZJ1', 'SAK-C1191', 'Filtro de aceite Etios/Yaris 1.5', 'Toyota', 'Filtros', '', 'A-04-1', 20, '36.00', 'BOB', NOTE],
    ['IMP-002', '17801-21050', 'MAN-C2774', 'Filtro de aire Yaris 2006-2013', 'Mann-Filter', 'Filtros', '', 'A-04-1', 10, '54.00', 'BOB', NOTE],
    ['IMP-003', '04465-0D140', 'BRE-P83106', 'Pastillas de freno delanteras Yaris', 'Brembo', 'Pastillas de freno', '', 'B-02-2', 6, '168.00', 'BOB', NOTE],
    ['IMP-004', '90919-01210', 'NGK-BKR6EYA', 'Bujía de níquel Hilux 2.4 nafta', 'NGK', 'Bujías', '', 'C-02-1', 36, '18.50', 'BOB', NOTE],
    ['IMP-005', '90916-02652', 'GAT-6PK2120', 'Correa de accesorios Hilux 2.7', 'Gates', 'Correas', '', 'D-02-2', 5, '102.00', 'BOB', NOTE],
    ['IMP-006', '48510-0K010', 'KYB-334511', 'Amortiguador delantero Hilux 4x2', 'KYB', 'Amortiguadores', '', 'E-02-2', 4, '365.00', 'BOB', NOTE],
    ['IMP-007', '31250-0K040', 'VAL-826835', 'Kit de embrague Hilux 2.5 diésel', 'Valeo', 'Embragues', '', 'F-01-1', 2, '980.00', 'BOB', NOTE],
    ['IMP-008', '31250-02200', 'VAL-826704', 'Kit de embrague Corolla 1.8', 'Valeo', 'Embragues', '', 'F-01-1', 3, '720.00', 'BOB', NOTE],
    ['IMP-009', '87139-0K020', 'DEN-DCF543P', 'Filtro de habitáculo Hilux 2016 en adelante', 'Denso', 'Filtros', '', 'A-04-2', 8, '52.00', 'BOB', NOTE],
    ['IMP-010', '04466-0K090', 'BOS-0986AB2771', 'Pastillas de freno traseras Fortuner', 'Bosch', 'Pastillas de freno', '', 'B-02-2', 0, '172.00', 'BOB', NOTE],
]

# El archivo con errores conserva además la fila de ejemplo de la plantilla, en la fila 2.
ERRORS = [
    ['IMP-011', '15601-44011', 'SAK-C1810', 'Filtro de aceite 2KD (sin ubicación)', 'Toyota', 'Filtros', '', '', 12, '41.00', 'BOB', NOTE],
    ['IMP-012', '90919-02239', 'DEN-IK16', 'Bobina de encendido Corolla (costo 0)', 'Denso', 'Bujías', '', 'C-02-2', 4, '0', 'BOB', NOTE],
    ['IMP-013', '04495-0K120', 'TOY-ZAP01', 'Zapatas de freno traseras Hilux (cantidad 2,5)', 'Toyota', 'Pastillas de freno', '', 'B-02-3', '2,5', '190.00', 'BOB', NOTE],
    ['IMP-001', '90915-YZZJ1', 'SAK-C1191', 'Filtro de aceite Etios (código repetido)', 'Toyota', 'Filtros', '', 'A-04-1', 5, '36.00', 'BOB', NOTE],
    ['IMP-014', '13568-79095', 'GAT-T286', 'Correa de distribución 2TR (en dólares)', 'Gates', 'Correas', '', 'D-02-3', 2, '45.00', 'USD', NOTE],
    ['FIL-001', '90915-YZZE1', 'SAK-C1139', 'Filtro de aceite Corolla/Yaris (ya existe)', 'Toyota', 'Filtros', '', 'A-01-1', 10, '38.00', 'BOB', NOTE],
    ['IMP-015', '48520-0K010', 'KYB-334512', 'Amortiguador delantero izquierdo Hilux', 'KYB', 'Amortiguadores', 'Toyota, Hilux, 2005-2015', 'E-02-3', 4, '365.00', 'BOB', NOTE],
]

# Código del producto, marca del vehículo, modelo, año desde, año hasta (vacío: un solo año), notas.
COMPAT_GOOD = [
    ['IMP-001', 'Toyota', 'Yaris', 2006, 2013, ''],
    ['IMP-001', 'Toyota', 'Etios', 2012, 2020, ''],
    ['IMP-002', 'Toyota', 'Yaris', 2006, 2013, ''],
    ['IMP-003', 'Toyota', 'Yaris', 2006, 2013, 'Solo eje delantero'],
    ['IMP-004', 'Toyota', 'Hilux', 2005, 2015, 'Motor 2.4 nafta'],
    ['IMP-005', 'Toyota', 'Hilux', 2016, 2024, ''],
    ['IMP-006', 'Toyota', 'Hilux', 2005, 2015, '4x2'],
    ['IMP-007', 'Toyota', 'Hilux', 2016, 2024, 'Diésel 2.5'],
    ['IMP-008', 'Toyota', 'Corolla', 2008, 2013, ''],
    ['IMP-009', 'Toyota', 'Hilux', 2016, 2024, ''],
    ['IMP-010', 'Toyota', 'Fortuner', 2016, 2024, ''],
]

COMPAT_ERRORS = [
    ['IMP-099', 'Toyota', 'Corolla', 2010, '', 'Código que no está en Productos'],
    ['IMP-002', 'Toyota', 'Yaris', 2013, 2006, 'Años al revés'],
]

COLUMNS = 'ABCDEFGHIJKL'


def cell(ref: str, value) -> str:
    if isinstance(value, int):
        return f'<c r="{ref}"><v>{value}</v></c>'
    if value == '':
        return ''
    return f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(value))}</t></is></c>'


def row_xml(number: int, values) -> str:
    cells = ''.join(cell(f'{col}{number}', v) for col, v in zip(COLUMNS, values))
    return f'<row r="{number}">{cells}</row>'


def replace_rows(sheet: str, rows, examples: int, last_column: str) -> str:
    """Deja el encabezado, las primeras `examples` filas de ejemplo de la plantilla y luego `rows`."""
    data = re.search(r'<sheetData>(.*)</sheetData>', sheet, re.S).group(1)
    body = [re.search(r'<row r="1".*?</row>', data, re.S).group(0)]
    for n in range(2, 2 + examples):
        body.append(re.search(rf'<row r="{n}".*?</row>', data, re.S).group(0))
    start = 2 + examples
    body += [row_xml(start + i, r) for i, r in enumerate(rows)]
    last = max(start + len(rows) - 1, 1)
    new_sheet = sheet.replace(data, ''.join(body))
    return re.sub(r'<dimension ref="[^"]*"/>', f'<dimension ref="A1:{last_column}{last}"/>', new_sheet)


def build(name: str, rows, compat, examples: int, compat_examples: int) -> None:
    with zipfile.ZipFile(TEMPLATE) as src:
        sheets = {
            SHEET: replace_rows(src.read(SHEET).decode('utf-8'), rows, examples, 'L'),
            COMPAT_SHEET: replace_rows(src.read(COMPAT_SHEET).decode('utf-8'), compat, compat_examples, 'H'),
        }
        target = OUT / name
        with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as out:
            for item in src.infolist():
                content = sheets[item.filename].encode('utf-8') if item.filename in sheets else src.read(item.filename)
                out.writestr(item, content)
    print(f'{target.relative_to(ROOT)}: {len(rows)} productos y {len(compat)} vehículos, más {examples + compat_examples} filas de ejemplo')


build('importacion-con-errores.xlsx', GOOD + ERRORS, COMPAT_GOOD + COMPAT_ERRORS, examples=1, compat_examples=2)
build('importacion-corregida.xlsx', GOOD, COMPAT_GOOD, examples=0, compat_examples=0)
