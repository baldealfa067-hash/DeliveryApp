export type PrintRow = { label: string; value?: string; detail?: string };
export type RestaurantPrintIdentity = { name?: string; phone?: string | null; id?: string };
export type RestaurantPrintDocument = {
  business?: RestaurantPrintIdentity;
  meta?: string[];
  rows: PrintRow[];
  total?: PrintRow;
  payment?: PrintRow[];
  footer?: { message: string; url: string };
};

export const itudooUrl = "https://itudoo.com";

export function printTicket(title: string, ticket: RestaurantPrintDocument) {
  document.getElementById("restaurant-print-ticket")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "restaurant-print-ticket";
  frame.title = title;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  document.body.appendChild(frame);
  const page = frame.contentDocument;
  const target = frame.contentWindow;
  if (!page || !target) {
    frame.remove();
    throw new Error("Print frame unavailable");
  }
  page.title = title;
  const style = page.createElement("style");
  style.textContent = `
    @page { margin: 4mm }
    * { box-sizing: border-box }
    body { margin: 0 auto; max-width: 112mm; color: #111; background: #fff;
      font: 10pt/1.35 Arial, sans-serif; overflow-wrap: anywhere }
    header, footer { text-align: center; padding-block: 2.5mm }
    h1, h2, p { margin: 0 }
    h1 { font-size: 15pt; margin-bottom: 1mm }
    h2 { font-size: 11pt; margin: 1.5mm 0 1mm }
    .meta { font-size: 9pt }
    .rows, .total, .payment, footer { border-top: 1px dashed #777 }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) max-content; gap: 2mm;
      padding: 1.4mm 0; break-inside: avoid }
    .row + .row { border-top: 1px solid #ddd }
    .value { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums }
    .detail { color: #444; font-size: 8pt; white-space: pre-wrap; margin-top: 0.4mm }
    .total { font-size: 12pt; font-weight: bold; margin-top: 1mm; padding: 2.5mm 0 }
    footer { margin-top: 2mm; break-inside: avoid }
    footer p { margin-bottom: 1mm }
    a { color: inherit; font-weight: bold }
  `;
  page.head.appendChild(style);
  const append = (parent: HTMLElement, tag: string, value?: string, className?: string) => {
    const node = page.createElement(tag);
    if (value) node.textContent = value;
    if (className) node.className = className;
    parent.appendChild(node);
    return node;
  };
  const header = append(page.body, "header");
  append(header, "h1", ticket.business?.name || "iTudoo");
  if (ticket.business?.phone) append(header, "p", ticket.business.phone);
  append(header, "h2", title);
  for (const line of ticket.meta ?? []) append(header, "p", line, "meta");

  const addRow = (parent: HTMLElement, row: PrintRow, className = "row") => {
    const line = append(parent, "div", undefined, className);
    const text = append(line, "div", row.label);
    if (row.detail) append(text, "p", row.detail, "detail");
    if (row.value) append(line, "strong", row.value, "value");
  };
  const items = append(page.body, "section", undefined, "rows");
  for (const row of ticket.rows) addRow(items, row);
  if (ticket.total) addRow(page.body, ticket.total, "row total");
  if (ticket.payment?.length) {
    const payment = append(page.body, "section", undefined, "payment");
    for (const row of ticket.payment) addRow(payment, row);
  }
  const footer = append(page.body, "footer");
  if (ticket.footer) append(footer, "p", ticket.footer.message);
  const link = page.createElement("a");
  link.textContent = "itudoo.com";
  link.href = ticket.footer?.url ?? itudooUrl;
  footer.appendChild(link);

  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  try {
    target.focus();
    target.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}

export async function downloadReceiptPdf(title: string, ticket: RestaurantPrintDocument, filename: string) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ format: "a5" });
  const width = pdf.internal.pageSize.getWidth();
  const maxY = pdf.internal.pageSize.getHeight() - 12;
  const margin = 12;
  let y = 14;
  const clean = (value: string) => value.replace(/[\u00a0\u202f]/g, " ");
  const space = (height: number) => {
    if (y + height > maxY) { pdf.addPage(); y = 14; }
  };
  const center = (value: string, size: number, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    for (const line of pdf.splitTextToSize(clean(value), width - margin * 2) as string[]) {
      space(6);
      pdf.text(line, width / 2, y, { align: "center" });
      y += size > 12 ? 7 : 5;
    }
  };
  const rule = () => {
    space(6);
    pdf.setDrawColor(140);
    pdf.setLineDashPattern([1, 1], 0);
    pdf.line(margin, y, width - margin, y);
    pdf.setLineDashPattern([], 0);
    y += 5;
  };
  const rows = (entries: PrintRow[], emphasis = false) => {
    for (const row of entries) {
      const value = clean(row.value ?? "");
      pdf.setFontSize(emphasis ? 13 : 10);
      pdf.setFont("helvetica", "bold");
      const valueWidth = value ? pdf.getTextWidth(value) + 4 : 0;
      pdf.setFont("helvetica", emphasis ? "bold" : "normal");
      const labels: string[] = pdf.splitTextToSize(clean(row.label), width - margin * 2 - valueWidth);
      for (const [index, line] of labels.entries()) {
        space(5);
        pdf.text(line, margin, y);
        if (!index && value) {
          pdf.setFont("helvetica", "bold");
          pdf.text(value, width - margin, y, { align: "right" });
          pdf.setFont("helvetica", emphasis ? "bold" : "normal");
        }
        y += 5;
      }
      if (row.detail) {
        pdf.setFontSize(8);
        for (const line of pdf.splitTextToSize(clean(row.detail), width - margin * 2) as string[]) {
          space(4);
          pdf.text(line, margin, y);
          y += 4;
        }
      }
      y += 1;
    }
  };

  center(ticket.business?.name || "iTudoo", 17, true);
  if (ticket.business?.phone) center(ticket.business.phone, 10);
  center(title, 12, true);
  for (const line of ticket.meta ?? []) center(line, 9);
  rule();
  rows(ticket.rows);
  if (ticket.total) { rule(); rows([ticket.total], true); }
  if (ticket.payment?.length) { rule(); rows(ticket.payment); }
  rule();
  if (ticket.footer) center(ticket.footer.message, 9);
  space(6);
  pdf.textWithLink("itudoo.com", margin, y, { url: ticket.footer?.url ?? itudooUrl });
  pdf.save(filename);
}
