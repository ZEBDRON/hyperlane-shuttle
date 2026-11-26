import type PDFDocument from 'pdfkit';

interface Receipt {
  bookingNumber: string;
  passengerName: string;
  phone: string | null;
  email: string | null;
  from: string | null;
  to: string | null;
  pickup: string | null;
  dropoff: string | null;
  date: string | null;
  time: string | null;
  subtotal: number;
  customFee: number;
  discount: number;
  tax: number;
  total: number;
}

const navy = '#0b2946';
const muted = '#59738b';
const border = '#cfdee8';
const panel = '#f4f8fa';
const blue = '#146ead';
const money = (cents: number) => '$' + (cents / 100).toFixed(2);
const dateFormatter = new Intl.DateTimeFormat('en-CA', { dateStyle: 'full', timeZone: 'UTC' });
const timeFormatter = new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });

export function drawReceipt(doc: InstanceType<typeof PDFDocument>, receipt: Receipt, logo: string) {
  const text = (value: string | null, x: number, y: number, width: number,
    options: { size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center'; height?: number } = {}) => {
    const { size = 10, bold = false, color = navy, align = 'left', height = 14 } = options;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
      .text(value || 'To be arranged', x, y, { width, align, height, ellipsis: true });
  };
  const line = (x: number, y: number, end: number) => doc.lineWidth(1).strokeColor(border).moveTo(x, y).lineTo(end, y).stroke();

  doc.rect(0, 0, 612, 18).fill(navy);
  doc.image(logo, 41, 45, { width: 287 });
  text('PAYMENT RECEIPT', 339, 55, 227, { size: 21, bold: true, align: 'right', height: 28 });
  doc.roundedRect(492, 86, 74, 26, 13).fill('#e2f3eb');
  text('PAID', 492, 94, 74, { bold: true, color: '#117554', align: 'center' });
  text('Booking ID', 366, 121, 200, { size: 9, color: muted, align: 'right' });
  text(receipt.bookingNumber, 366, 133, 200, { size: 12, bold: true, align: 'right' });
  text('Terrace, British Columbia  |  hyperlane.ca  |  support@hyperlane.ca  |  +1 250-922-4620',
    46, 158, 520, { size: 8.5, color: muted });
  line(46, 181, 566);

  doc.roundedRect(46, 203, 237, 102, 11).fillAndStroke(panel, border);
  text('PASSENGER', 62, 217, 205, { size: 9, bold: true, color: blue });
  text(receipt.passengerName, 62, 235, 205, { size: 12, bold: true, height: 27 });
  if (receipt.phone) text(receipt.phone, 62, 263, 205, { size: 9, color: muted });
  if (receipt.email) text(receipt.email, 62, 279, 205, { size: 9, color: muted, height: 20 });

  doc.roundedRect(46, 330, 520, 172, 13).fillAndStroke('#ffffff', border);
  doc.save().roundedRect(46, 330, 520, 172, 13).clip().rect(46, 330, 520, 38).fill('#e8f2f8').restore();
  text('TRIP DETAILS', 64, 346, 480, { size: 10, bold: true });
  const routeFont = 13;
  doc.font('Helvetica-Bold').fontSize(routeFont);
  const availableRouteWidth = 416;
  const toWidth = Math.max(60, doc.widthOfString(receipt.to || 'To be arranged') + 5);
  const fromWidth = Math.min(availableRouteWidth - 60, Math.max(60,
    Math.min(doc.widthOfString(receipt.from || 'To be arranged') + 5, availableRouteWidth - toWidth)));
  const arrowX = 64 + fromWidth + 8;
  text(receipt.from, 64, 386, fromWidth, { size: routeFont, bold: true, height: 29 });
  doc.lineWidth(1.8).strokeColor(blue).moveTo(arrowX, 394).lineTo(arrowX + 46, 394)
    .moveTo(arrowX + 39, 389).lineTo(arrowX + 46, 394).lineTo(arrowX + 39, 399).stroke();
  const destinationX = arrowX + 60;
  text(receipt.to, destinationX, 386, 548 - destinationX, { size: routeFont, bold: true, height: 29 });
  text('PICKUP', 64, 417, 236, { size: 8.5, bold: true, color: muted });
  text('DROP-OFF', 314, 417, 234, { size: 8.5, bold: true, color: muted });
  text(receipt.pickup, 64, 432, 236, { height: 35 });
  text(receipt.dropoff, 314, 432, 234, { height: 35 });
  const date = receipt.date ? new Date(receipt.date + 'T00:00:00Z') : null;
  const time = receipt.time ? new Date('2000-01-01T' + receipt.time.slice(0, 5) + ':00Z') : null;
  text('DATE', 64, 472, 236, { size: 8.5, bold: true, color: muted });
  text('DEPARTURE TIME', 314, 472, 234, { size: 8.5, bold: true, color: muted });
  text(date && Number.isFinite(date.getTime()) ? dateFormatter.format(date) : null, 64, 485, 236);
  text(time && Number.isFinite(time.getTime()) ? timeFormatter.format(time).replace(/\./g, '').toUpperCase() : null, 314, 485, 234);

  text('Thank you for travelling with Hyperlane.', 46, 535, 292, { size: 13, bold: true, height: 20 });
  text('This receipt confirms payment for the passenger shuttle booking shown above. Please keep it for your records.',
    46, 560, 266, { size: 9, color: muted, height: 44 });
  doc.lineWidth(2).roundedRect(345, 521, 221, 145, 12).fillAndStroke(panel, border);
  const charges: [string, string][] = [['Shuttle fare', money(receipt.subtotal - receipt.customFee)]];
  if (receipt.customFee) charges.push(['Custom location fee', money(receipt.customFee)]);
  if (receipt.discount) charges.push(['Discount', '-' + money(receipt.discount)]);
  charges.push(['GST (5%)', money(receipt.tax)]);
  const rowGap = charges.length > 2 ? 15 : 24;
  for (const [index, [label, amount]] of charges.entries()) {
    const y = 544 + index * rowGap;
    const color = label.startsWith('GST') ? muted : navy;
    text(label, 363, y, 120, { size: 9, color });
    text(amount, 478, y, 70, { size: 9, color, align: 'right' });
  }
  const totalY = Math.max(608, 560 + (charges.length - 1) * rowGap + 9);
  line(363, totalY - 15, 548);
  text('TOTAL PAID', 363, totalY, 90, { size: 11, bold: true });
  text(money(receipt.total), 453, totalY - 3, 95, { size: 18, bold: true, align: 'right', height: 23 });
  text('CAD', 478, totalY + 21, 70, { size: 8.5, color: muted, align: 'right' });

  line(46, 699, 566);
  text('HYPERLANE SOLUTIONS', 46, 712, 240, { size: 8.5, bold: true });
  text('Moving Critical Operations Forward', 46, 727, 240, { size: 8.5, color: muted });
  text('24/7 Support: +1 250-922-4620', 326, 712, 240, { size: 8.5, color: muted, align: 'right' });
  text('support@hyperlane.ca', 326, 727, 240, { size: 8.5, color: muted, align: 'right' });
}
