// Local-only Excel export. Both editions are built from scratch without an XLSX template.
(() => {
  'use strict';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

  // ZIP method 0 (stored). All part names are constant ASCII strings.
  function archive(parts) {
    const encoder = new TextEncoder();
    const table = Uint32Array.from({length: 256}, (_, n) => {
      for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
      return n;
    });
    const u16 = n => [n & 255, (n >>> 8) & 255];
    const u32 = n => [...u16(n), ...u16(n >>> 16)];
    const records = [], directory = [];
    let offset = 0, size = 0;
    for (const [path, content] of Object.entries(parts)) {
      const name = encoder.encode(path), data = encoder.encode(xml + content);
      let crc = -1;
      for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
      const meta = [...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(33),
        ...u32(~crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
      const local = new Uint8Array([...u32(0x04034b50), ...meta, ...name]);
      const central = new Uint8Array([...u32(0x02014b50), ...u16(20), ...meta,
        ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]);
      records.push(local, data);
      directory.push(central);
      offset += local.length + data.length;
      size += central.length;
    }
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0),
      ...u16(directory.length), ...u16(directory.length), ...u32(size), ...u32(offset), ...u16(0)]);
    return new Blob([...records, ...directory, end], {type: mime + '.sheet'});
  }

  function styles(customer) {
    const fonts = [
      ['1A2A41', 10], ['FFFFFF', 16, true], ['FFFFFF', 10, true], ['244569', 10, true],
      ['155EB0', 10], ['A41234', 11, true], ['536578', 9]
    ].map(([color, size, bold]) => '<font>' + (bold ? '<b/>' : '') + '<sz val="' + size +
      '"/><color rgb="FF' + color + '"/><name val="Malgun Gothic"/></font>');
    const fills = ['none','gray125','14243C','304361','E7EFF8','F4F8FD','FFF0F2','B40D35','FFEB59'].map((c, i) =>
      '<fill><patternFill patternType="' + (i < 2 ? c + '"/>' : 'solid"><fgColor rgb="FF' + c +
      '"/><bgColor indexed="64"/></patternFill>') + '</fill>');
    const xfs = [], index = {};
    function xf(name, font, fill, align, fmt = 0) {
      index[name] = xfs.length;
      xfs.push('<xf numFmtId="' + fmt + '" fontId="' + font + '" fillId="' + fill +
        '" borderId="' + Number(!fill && xfs.length > 0) + '" xfId="0" applyFont="1" applyFill="1"' +
        ' applyAlignment="1" applyNumberFormat="1" applyBorder="1"><alignment horizontal="' + align +
        '" vertical="center"' + (align === 'center' ? '' : ' indent="1"') +
        (fmt ? ' shrinkToFit="1"' : ' wrapText="1"') + '/></xf>');
    }
    xf('base', 0, 0, 'left');
    xf('title', 1, 2, 'left');
    xf('date', 2, 7, 'center');
    xf('label', 3, 4, 'center');
    xf('header', 2, 3, 'center');
    xf('plan', 3, 4, 'left');
    xf('text', 0, 0, 'left');
    xf('qty', customer ? 0 : 4, 0, 'center', 3);
    xf('won', 0, 0, 'right', 3);
    xf('totalLabel', 5, 6, 'right');
    xf('sum', 5, 6, 'right', 3);
    if (!customer) {
      xf('hint', 6, 5, 'center');
      xf('model', 3, 5, 'center');
      xf('subtotal', 3, 4, 'center');
      xf('usdSum', 3, 4, 'right', 4);
      xf('wonSum', 3, 8, 'right', 3);
      xf('derived', 0, 0, 'center', 10);
      xf('fx', 4, 5, 'center', 4);
      xf('pct', 4, 5, 'center', 10);
      xf('input', 4, 0, 'right', 4);
      xf('rate', 4, 0, 'center', 10);
      xf('usd', 0, 0, 'right', 4);
    }
    return {index, part: '<styleSheet xmlns="' + sheetNS + '"><fonts count="' + fonts.length + '">' +
      fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills>' +
      '<borders count="2"><border/><border><bottom style="thin"><color rgb="FFDFE6EF"/></bottom></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'};
  }

  // User strings always stay in inlineStr cells, including those starting with =, +, - or @.
  function literal(value) {
    return String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
      .replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }
  function height(text, chars) {
    const lines = String(text ?? '').split('\n').reduce((n, line) =>
      n + Math.max(1, Math.ceil(line.replace(/[^\x00-\x7f]/g, 'xx').length / chars)), 0);
    return Math.min(408, 10 + 17 * lines);
  }

  window.quoteExcel = (input, customer = false) => {
    const {index, part} = styles(customer);
    const name = customer ? '견적서' : '내부 원가표';
    const widths = customer ? [26, 48, 9, 18, 19] : [19, 30, 8, 15, 16, 11, 15, 16, 17, 17, 17, 3, 14, 14];
    const headings = customer ? ['품목 코드', '품목 및 사양', '수량', '제안단가 (원)', '제안금액 (원)'] :
      ['Model', 'Model#', 'Qty', 'List Price', 'List Total', 'DC', 'Net Price', 'Net Total', '원가', '총판', 'Reseller'];
    const last = customer ? 'E' : 'K';
    const rows = [], merges = [];
    let row = 0, cells = [];
    const start = () => { row++; cells = []; };
    const finish = h => rows.push('<row r="' + row + '" ht="' + h + '" customHeight="1">' + cells.join('') + '</row>');
    function text(col, value, style, end) {
      if (end) merges.push('<mergeCell ref="' + col + row + ':' + end + row + '"/>');
      cells.push('<c r="' + col + row + '" s="' + index[style] + '" t="inlineStr"><is><t xml:space="preserve">' +
        literal(value) + '</t></is></c>');
    }
    function num(col, value, style, formula) {
      if (!Number.isFinite(value)) throw new TypeError('입력한 수치를 확인해 주세요.');
      cells.push('<c r="' + col + row + '" s="' + index[style] + '">' +
        (formula ? '<f>' + formula + '</f>' : '') + '<v>' + value + '</v></c>');
    }
    start(); finish(10);
    start();
    text('A', 'F5   |   ' + name, 'title', customer ? 'C' : 'I');
    text(customer ? 'D' : 'J', input.date, 'date', last);
    finish(38);
    for (const [label, value] of [['고객사', input.client], ['프로젝트', input.title]]) {
      start(); text('A', label, 'label'); text('B', value, 'text', last); finish(height(value, customer ? 72 : 123));
    }
    if (!customer) {
      start();
      text('A', '환율 (원/USD)', 'label'); num('B', input.fx, 'fx');
      text('C', '총판 마진율', 'label', 'D'); num('E', input.margin / 100, 'pct');
      text('F', '리셀러 마진율', 'label', 'G'); num('H', input.reseller / 100, 'pct');
      text('I', 'List · Net은 USD, 원가 · 총판 · Reseller는 원 단위입니다.', 'hint', 'K');
      text('M', '파란색은 입력값입니다.', 'hint', 'N');
      finish(38);
    }
    start();
    headings.forEach((label, i) => text(String.fromCharCode(65 + i), label, 'header'));
    if (!customer) {
      text('M', '서비스 정가율', 'label');
      text('N', '서비스 순가율', 'label');
    }
    finish(31);
    const header = row;
    for (const plan of input.plans) {
      if (!plan.lines.length) continue;
      if (customer) {
        start(); text('A', plan.name, 'plan', last); finish(height(plan.name, 80));
      }
      const first = row + 1, end = row + plan.lines.length;
      if (!customer && first < end) merges.push('<mergeCell ref="A' + first + ':A' + end + '"/>');
      for (const line of plan.lines) {
        start();
        if (customer) {
          // The public workbook is independent of the internal sheet. Only final
          // customer prices are copied, with rounding left to Excel's number format.
          text('A', line.sku, 'text'); text('B', line.desc, 'text'); num('C', line.qty, 'qty');
          num('D', line.unit, 'won'); num('E', line.amount, 'won');
          finish(Math.max(height(line.sku, widths[0] - 5), height(line.desc, widths[1] - 7)));
          continue;
        }
        const linkedList = line.kind === 'service' && line.rate != null;
        const linkedNet = line.kind === 'service' && line.netRate != null;
        if (row === first) text('A', plan.name, 'model');
        text('B', line.sku, 'text'); num('C', line.qty, 'qty');
        num('D', line.list, linkedList ? 'usd' : 'input', linkedList ? 'D' + first + '*M' + row : '');
        num('E', line.listTotal, 'usd', 'D' + row + '*C' + row);
        if (linkedNet) {
          num('F', line.list ? 1 - line.net / line.list : 0, 'derived',
            'IF(D' + row + '=0,0,1-G' + row + '/D' + row + ')');
          num('G', line.net, 'usd', 'G' + first + '*N' + row);
        } else {
          num('F', line.dc / 100, 'rate');
          num('G', line.net, 'usd', 'D' + row + '*(1-F' + row + ')');
        }
        num('H', line.total, 'usd', 'G' + row + '*C' + row);
        num('I', line.krw, 'won', 'H' + row + '*$B$5');
        num('J', line.distributor, 'won', 'I' + row + '/(1-$E$5)');
        num('K', line.amount, 'won', 'J' + row + '/(1-$H$5)');
        if (linkedList) num('M', line.rate / 100, 'rate');
        if (linkedNet) num('N', line.netRate / 100, 'rate');
        finish(Math.max(height(line.sku, widths[1] - 5), Math.ceil(height(plan.name, widths[0] - 2) / plan.lines.length)));
      }
      start();
      const sum = (col, value, style) => num(col, value, style, 'SUM(' + col + first + ':' + col + end + ')');
      if (customer) {
        text('A', '구성 합계 (원)', 'totalLabel', 'D');
        sum('E', plan.sum, 'sum');
      } else {
        text('A', 'Sub-Total', 'subtotal', 'D');
        sum('E', plan.listTotal, 'usdSum');
        text('F', '', 'subtotal', 'G');
        sum('H', plan.usd, 'usdSum');
        sum('I', plan.cost, 'wonSum');
        sum('J', plan.distributor, 'wonSum');
        sum('K', plan.sum, 'wonSum');
      }
      finish(31);
      start(); finish(9);
    }
    const cols = widths.map((w, i) => '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + w + '" customWidth="1"/>');
    const sheet = '<worksheet xmlns="' + sheetNS + '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      '<sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="' + (customer ? 95 : 80) + '">' +
      '<pane ySplit="' + header + '" topLeftCell="A' + (header+1) + '" activePane="bottomLeft" state="frozen"/>' +
      '</sheetView></sheetViews><cols>' + cols.join('') + '</cols><sheetData>' + rows.join('') + '</sheetData>' +
      '<mergeCells count="' + merges.length + '">' + merges.join('') + '</mergeCells>' +
      (customer ? '' : '<dataValidations count="2">' +
        '<dataValidation type="decimal" operator="greaterThan" showErrorMessage="1" error="환율은 0보다 커야 합니다." sqref="B5">' +
        '<formula1>0</formula1></dataValidation>' +
        '<dataValidation type="custom" showErrorMessage="1" error="마진율은 0% 이상 100% 미만입니다." sqref="E5 H5">' +
        '<formula1>AND(ISNUMBER(E5),E5&gt;=0,E5&lt;1)</formula1></dataValidation></dataValidations>') +
      '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.5" header="0.2" footer="0.2"/>' +
      '<pageSetup paperSize="9" orientation="' + (customer ? 'portrait' : 'landscape') + '" fitToWidth="1" fitToHeight="0"/>' +
      '<headerFooter><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>';
    const workbook = '<workbook xmlns="' + sheetNS + '" xmlns:r="' + relNS + '"><sheets><sheet name="' + name +
      '" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">\'' +
      name + '\'!$' + header + ':$' + header + '</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">\'' +
      name + '\'!$A$2:$' + last + '$' + (row-1) + '</definedName></definedNames><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>';
    const rels = items => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      items.map(([kind, path], i) => '<Relationship Id="rId' + (i+1) + '" Type="' + relNS + '/' + kind + '" Target="' + path + '"/>').join('') +
      '</Relationships>';
    return archive({
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="' + mime + '.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="' + mime + '.styles+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + mime + '.worksheet+xml"/></Types>',
      '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
      'xl/workbook.xml': workbook,
      'xl/_rels/workbook.xml.rels': rels([['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml']]),
      'xl/styles.xml': part,
      'xl/worksheets/sheet1.xml': sheet
    });
  };
})();
