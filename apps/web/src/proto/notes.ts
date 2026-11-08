export interface NotesTableData {
  title: string;
  columns: string[];
  rows: string[][];
}

// Una celda no puede romper la tabla: el "|", el salto de línea y el HTML van escapados.
function cell(text: string): string {
  return text
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/</g, '&lt;')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br>');
}

const row = (cells: string[]) => `| ${cells.join(' | ')} |`;

export function notesToMarkdown(tables: NotesTableData[], date: string): string {
  const sections = tables.map(({ title, columns, rows }) => {
    const filled = rows.filter((r) => r.some((c) => c.trim() !== ''));
    return [
      `## ${title}`,
      '',
      row(columns),
      row(columns.map(() => '---')),
      ...filled.map((r) => row(r.map(cell))),
      ...(filled.length === 0 ? ['', '(Sin filas)'] : []),
    ].join('\n');
  });
  return [
    '# Apuntes de la reunión',
    '',
    `Exportado el ${date}. Los datos del prototipo son inventados.`,
    '',
    sections.join('\n\n'),
    '',
  ].join('\n');
}
