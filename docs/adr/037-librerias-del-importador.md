# ADR-037: Librerías del importador de Excel y CSV

- **Estado**: Propuesto (2026-11-16). El responsable del proyecto lo aprobó el 2026-11-16; las dependencias entran con el PR del bloque B (IMP-04 a IMP-06)
- **Relacionado**: ADR-004 (dinero), ADR-027 (catálogo); `docs/plan-importador.md` IMP-01, IMP-04 a IMP-06; `docs/diseno-importador.md`

## Contexto

El importador lee la plantilla `docs/plantillas/plantilla-productos.xlsx` y su equivalente en CSV. El archivo lo sube un usuario, así que es una entrada no confiable. IMP-01 pide una librería:

- **Sin ejecutar nada:** ni macros ni fórmulas.
- **Con defensa contra archivos comprimidos maliciosos.**
- **Con versión exacta** que cumpla la regla de 14 días de `pnpm-workspace.yaml`.

La plantilla usa poco del formato:

- **Hojas:** cuatro.
- **Celdas:** texto compartido o en línea, números y fórmulas con su valor ya calculado.
- **Validación de datos.**

No hace falta escribir xlsx en producción, ni leer estilos, fechas, gráficos o tablas dinámicas.

ADR-004 ya pide `decimal.js` en un módulo único, `packages/shared/money`. El costo leído de Excel (por ejemplo, `4.5599999999999996`) se redondea a 4 decimales, mitad al par (Q-5), y eso necesita aritmética decimal.

## Decisión

**No usar una librería "todo en uno" de Excel.** El lector se arma con tres piezas pequeñas, sin dependencias o casi, más `decimal.js`. Todas las versiones cumplen la regla de 14 días, medida al 2026-11-16, y no tienen avisos en OSV a esa fecha.

| Pieza | Paquete | Versión | Publicada | Dependencias | Dónde |
|---|---|---|---|---|---|
| Descompresión del zip del xlsx | `fflate` | 0.8.3 | 2026-05-16 | 0 | `apps/api` |
| Lectura del XML de las hojas, por eventos | `sax` | 1.6.1 | 2026-07-24 | 0 | `apps/api` |
| Tipos de `sax` (solo desarrollo) | `@types/sax` | 1.2.7 | 2023-11-07 | — | `apps/api`, `devDependencies` |
| CSV | `csv-parse` | 7.0.3 | 2026-09-25 | 0 | `apps/api` |
| Aritmética decimal | `decimal.js` | 10.6.0 | 2025-07-06 | 0 | `packages/shared` (módulo `money` de ADR-004) |

**Motivos de cada elección:**

- **`fflate`:**
  - Descomprime por partes: el lector cuenta los bytes que salen y corta en cuanto pasa el límite, sin confiar en el tamaño que declara el zip.
  - Trae sus tipos.
  - Sirve también para generar en los tests los xlsx de prueba, sin otra dependencia.
- **`sax`:**
  - Lee por eventos, así que una hoja de 50.000 filas no se carga entera como árbol.
  - Mantenida: última versión de 2026.
  - No resuelve entidades externas. Igual, el lector rechaza todo `<!DOCTYPE>` y así evita las entidades declaradas.
  - Se usa en modo estricto.
- **`csv-parse`:** cumple RFC 4180 (comillas, saltos de línea dentro de una celda) y trae sus tipos. Se usa con el API de flujo, para cortar a las 50.000 filas.
- **`decimal.js`:** ya lo eligió ADR-004. Este ADR solo fija la versión.

**Alternativas descartadas:**

| Paquete | Versión elegible | Publicada | Dependencias | Motivo |
|---|---|---|---|---|
| `xlsx` (SheetJS, en npm) | 0.18.5 | 2022-03-24 | 7 | Avisos GHSA-4r6h-8v6p-xvw6 (contaminación de prototipo) y GHSA-5pgg-2g8v-p4x9 (ReDoS). Las versiones corregidas no se publican en npm |
| `exceljs` | 4.4.0 | 2023-10-19 | 9, entre ellas `archiver`, `unzipper` y `tmp` | Sin publicaciones desde 2023, escribe archivos temporales y trae lo necesario para escribir xlsx, que el importador no usa |
| `read-excel-file` | 9.3.14 | 2026-10-29 | 4 (`saxen`, `fflate`, `worker-f`, `unzipper-esm`) | Sin tipos propios. Publica versiones casi cada semana (9.3.17 el 2026-11-13), y eso choca con la regla de 14 días en cada actualización |
| `fast-xml-parser` | 5.11.2 | 2026-09-29 | 6 | Aviso GHSA-474x-hrwr-fgx4 (consumo de CPU cuadrático) en la versión elegible. Arma el árbol completo en memoria |
| `saxes` | 6.0.0 | 2021-11-07 | 1 (`xmlchars`, de 2019) | Buen candidato, con tipos y XML estricto, pero sin publicaciones desde 2021 |
| `yauzl` | 3.4.0 | 2026-06-07 | 1 (`pend`) | Necesita leer el archivo con acceso aleatorio y no trae tipos. `fflate` alcanza |
| `node-stream-zip` | 1.16.0 | 2026-07-22 | 0 | Trabaja sobre un archivo en disco; el importador recibe el archivo en memoria |
| `papaparse` | 5.7.0 | 2026-08-24 | 0 | Pensada para el navegador y sin tipos propios |
| `big.js` | 7.0.1 | 2025-04-21 | 0 | ADR-004 ya eligió `decimal.js`, y `big.js` no trae tipos |

**Reglas del lector**, que se prueban en IMP-04 a IMP-06:

1. **Tamaño y filas:** más de 20 MB o más de 50.000 filas, rechazado (`docs/plan-importador.md` IMP-04).
2. **Zip malicioso:** se cuenta lo descomprimido de las partes que se leen y se corta si pasa de 128 MiB en total. El tamaño que declara el zip no se usa. La justificación medida está en "Medición del tope de 128 MiB". Con el mismo tope se cuenta, en caracteres, el texto ya resuelto de las celdas: un texto compartido se descomprime una vez, pero cada celda que lo usa lo repite (revisión de seguridad del bloque B).
3. **Firma del archivo:** un archivo que empieza con la firma de OLE (`D0 CF 11 E0`) es un xlsx protegido con contraseña o un `.xls` viejo, y se rechaza con un mensaje propio. Lo que no es zip ni CSV, rechazado.
4. **Macros:** si existe `xl/vbaProject.bin` o el tipo de contenido es `macroEnabled`, se rechaza.
5. **Fórmulas:** nunca se evalúan; se usa el valor calculado que guardó Excel (`<v>`). Una fórmula sin valor guardado es un error de celda.
6. **XML:** cualquier `<!DOCTYPE>` es un error de archivo.
7. **Partes del xlsx:** solo se leen `xl/workbook.xml`, sus relaciones, `xl/sharedStrings.xml` y las hojas `Productos` y `Compatibilidad`. El resto del zip se ignora sin descomprimirlo.

## Quién publicó `sax` 1.6.1 y qué cambió

Consultado en el registro de npm el 2026-11-16:

- **Quién la publicó:** `isaacs`, que es el único mantenedor del paquete y quien publicó también 1.5.0 y 1.6.0. Fue el 2026-07-24, desde el commit `961ceee` de `github.com/isaacs/sax-js`.
- **Procedencia:** la versión no trae atestación de procedencia en npm, igual que las anteriores.
- **Diferencias con 1.6.0** (2026-03-17, según `npm diff`): solo cambian `lib/sax.js` y el número de versión en `package.json`. No hay dependencias nuevas ni scripts de instalación. Los cambios endurecen el parser:
  1. Las tablas de entidades (`XML_ENTITIES` y `ENTITIES`) se crean sin prototipo (`Object.create(null)`). Así, un nombre como `&constructor;` ya no encuentra una propiedad heredada.
  2. Una referencia numérica (`&#…;`) que no es un carácter válido de XML (por ejemplo, `&#0;` o un sustituto UTF-16) es error en modo estricto.
  3. `<![CDATA[` y `<!DOCTYPE` se reconocen con una expresión regular sin distinguir mayúsculas, en vez de pasar el texto a mayúsculas. El resultado es el mismo.

Ninguno de los tres cambia cómo lo usa el lector: modo estricto, rechazo de todo DOCTYPE y solo las entidades predefinidas de XML.

## Medición del tope de 128 MiB

**Tope: 128 MiB [SUPUESTO del responsable, 2026-11-16].** Primero se fijó en 100 MiB, pero el peor caso medido con 50.000 filas descomprime 101,4 MiB: textos largos y las fórmulas de la plantilla copiadas en `Compatibilidad` hasta el final. Con el tope anterior, ese archivo legítimo se rechazaba. Ningún documento fija el tope; si el dueño o el uso real muestran archivos más grandes, se vuelve a medir.

Medido en local el 2026-11-16 (`import-file-size.test.ts`), con libros generados en el test: 50.000 filas en `Productos` y 50.000 en `Compatibilidad`, con datos ficticios y textos compartidos como los escribe Excel. En los casos con fórmulas, las celdas G y H de `Compatibilidad` llevan las de la fila 5 de la plantilla real.

| Libro | Comprimido | Descomprimido (lo que se lee) | Del tope de 128 MiB | Lectura y normalización |
|---|---|---|---|---|
| Plantilla real, vacía | 0,7 MiB | 4,4 MiB | 3 % | — |
| Textos de largo realista | 4,40 MiB | 45,19 MiB | 35 % | 4,5 s |
| Textos largos (nombre 200, vehículos 250 y notas 250 caracteres) | 4,66 MiB | 62,40 MiB | 49 % | 4,7 s |
| Largo realista, con las fórmulas de la plantilla en `Compatibilidad` hasta la fila 50.001 | 7,93 MiB | 84,23 MiB | 66 % | 4,9 s |
| Textos largos y fórmulas | 8,18 MiB | 101,44 MiB | 79 % | 5,0 s |

**Qué dice el dato:**

- **Lo que pesa es la hoja `Compatibilidad`:** la fórmula de H no es compartida, así que cada fila la repite completa (la fila 5 de la plantilla ocupa 882 bytes). La hoja `Validación`, de 4 MB, no se lee.
- **Margen:** con 128 MiB entran los cuatro casos. El peor queda con un margen de 1,26 veces.

**La bomba** (`zip-bomb-8.test.ts` y `zip-bomb-128.test.ts`):

- **El archivo:** 1,0 MiB comprimido que declara 1 KiB y se expande a 1 GiB de espacios dentro de `<sheetData>`, que es XML válido.
- **Un proceso por tope:** el pico de memoria se mide con `maxRSS`, que es del proceso y solo sube. Por eso cada tope va en su propio archivo, que Vitest corre en un proceso aparte (comprobado por PID). `testing/zip-bomb.ts` hace fallar la medición si el proceso ya midió otra.
- **Con tope de 8 MiB:** corta en 147 ms, con un pico de +42,6 MiB.
- **Con tope de 128 MiB:** corta en 1,35 s, con un pico de +109,4 MiB.
- **El pico sigue al tope y no al GiB de la bomba:** el test exige menos de tope + 48 MiB.
- **Mutación M09:** descomprimir la parte entera antes de leerla hace fallar los dos casos, con picos de unos 1.000 MiB.

## Instalación (2026-11-16)

- **Versiones:** se agregaron exactas, sin rangos: `fflate` 0.8.3, `sax` 1.6.1 y `csv-parse` 7.0.3 en `apps/api`; `@types/sax` 1.2.7 como dependencia de desarrollo; y `decimal.js` 10.6.0 en `packages/shared`.
- **`pnpm audit`:** 3 avisos moderados, los mismos que en `main` sin estas dependencias: `esbuild` (vía `drizzle-kit`), `glob` y `minimatch` (vía `testcontainers` y `eslint`). Ninguno viene de los paquetes nuevos.
- **osv-scanner:** corre en CI (job "Vulnerabilidades en dependencias"). Su resultado está en el PR del bloque B.
- **`sax` se carga con `createRequire`:** es CommonJS y asigna sus exportaciones dentro de una función, así que Node no las expone como nombres importables desde ESM.
- **`decimal.js` se importa por nombre** (`import { Decimal }`). El import por defecto no compila con `module: nodenext`.

## Consecuencias

- **Lo que hay que mantener:** un lector propio de SpreadsheetML, con 7 reglas y solo lo que usa la plantilla. Cambiar la plantilla (columnas, hojas) obliga a cambiar el lector y sus tests (IMP-05).
- **Dependencias en producción:** son 5 paquetes en `apps/api` y `packages/shared`, sin dependencias transitivas, salvo los tipos de `sax`, que son solo de desarrollo.
- **`@types/sax` 1.2.7 es de 2023:** si dejara de coincidir con `sax`, el riesgo queda en los tipos, no en tiempo de ejecución.
- **`sax` usa la licencia BlueOak-1.0.0:** es permisiva, como MIT. El repositorio no tiene una política de licencias que la excluya.
- **Mientras el responsable no lea el ADR, no entra nada:** `pnpm audit` y osv-scanner de CI revisan las versiones recién cuando se agregan, en el PR del bloque B. Si para entonces aparece un aviso, se vuelve a este ADR antes de seguir.
- **El tamaño de un xlsx no es comparable con el de un CSV:** el límite de 20 MB es por archivo subido, comprimido o no.
