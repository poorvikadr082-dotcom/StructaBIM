import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ReportSheet {
  name: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export function exportToExcel(fileName: string, sheets: ReportSheet[]): void {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const aoa = [sheet.columns, ...sheet.rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
  }
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportToPdf(params: {
  fileName: string;
  title: string;
  subtitle: string;
  metadata: Array<[string, string]>;
  tables: ReportSheet[];
  footerNote?: string;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(params.title, 40, 42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(params.subtitle, 40, 60);

  let yPos = 80;
  if (params.metadata.length > 0) {
    autoTable(doc, {
      startY: yPos,
      body: params.metadata,
      theme: 'plain',
      styles: { fontSize: 9, cellPadding: 3, textColor: [30, 41, 59] },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 140 },
        1: { cellWidth: 500 },
      },
      margin: { left: 40, right: 40 },
    });
    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    yPos = (last?.finalY || yPos) + 16;
  }

  for (const tbl of params.tables) {
    if (yPos > 480) {
      doc.addPage();
      yPos = 42;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(tbl.name, 40, yPos);
    yPos += 8;

    autoTable(doc, {
      startY: yPos,
      head: [tbl.columns],
      body: tbl.rows.map((r) => r.map((cell) => String(cell))),
      theme: 'grid',
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontSize: 8.5 },
      styles: { fontSize: 8, cellPadding: 4, textColor: [15, 23, 42] },
      margin: { left: 40, right: 40 },
    });

    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    yPos = (last?.finalY || yPos) + 22;
  }

  if (params.footerNote) {
    if (yPos > 520) {
      doc.addPage();
      yPos = 42;
    }
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(params.footerNote, 40, yPos, { maxWidth: 740 });
  }

  doc.save(params.fileName.endsWith('.pdf') ? params.fileName : `${params.fileName}.pdf`);
}
