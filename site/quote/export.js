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
    const fills = ['none','gray125','14243C','304361','E7EFF8','F4F8FD','FFF0F2','B40D35'].map((c, i) =>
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
      xf('setting', 4, 5, 'center', 3);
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
    const widths = customer ? [3, 26, 48, 9, 18, 19] : [3, 24, 39, 10, 11, 15, 11, 15, 15, 16, 16, 17];
    const headings = ['품목 코드', '품목 및 사양', '수량', ...(customer ? [] :
      ['지원율', '정가 (USD)', '할인율', '순단가 (USD)', '순금액 (USD)', '환산단가 (원)']), '제안단가 (원)', '제안금액 (원)'];
    const last = customer ? 'F' : 'L', beforeLast = customer ? 'E' : 'K';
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
    text('B', 'F5   |   ' + name, 'title', customer ? 'D' : 'J');
    text(beforeLast, input.date, 'date');
    merges.push('<mergeCell ref="' + beforeLast + row + ':' + last + row + '"/>');
    finish(38);
    for (const [label, value] of [['고객사', input.client], ['프로젝트', input.title]]) {
      start(); text('B', label, 'label'); text('C', value, 'text', last); finish(height(value, customer ? 72 : 123));
    }
    if (!customer) {
      start();
      text('B', '환율 (원/USD)', 'label'); num('C', input.fx, 'fx');
      text('D', '부대비용', 'label'); num('E', input.fee / 100, 'pct');
      text('F', '목표 마진율', 'label'); num('G', input.margin / 100, 'pct');
      text('H', '반올림 (원)', 'label'); num('I', input.step, 'setting');
      text('J', '파란색은 직접 입력하는 값입니다.', 'hint', 'L');
      finish(32);
    }
    start();
    headings.forEach((label, i) => text(String.fromCharCode(66 + i), label, 'header'));
    finish(31);
    const header = row;
    for (const plan of input.plans) {
      if (!plan.lines.length) continue;
      start(); text('B', plan.name, 'plan', last); finish(height(plan.name, customer ? 80 : 135));
      const first = row + 1;
      for (const line of plan.lines) {
        start();
        text('B', line.sku, 'text'); text('C', line.desc, 'text'); num('D', line.qty, 'qty');
        if (customer) {
          num('E', line.unit, 'won');
        } else {
          const derived = line.kind === 'service' && line.rate != null;
          if (derived) num('E', line.rate / 100, 'rate');
          num('F', line.list, derived ? 'usd' : 'input', derived ? 'F' + first + '*E' + row : '');
          num('G', line.dc / 100, 'rate');
          num('H', line.net, 'usd', 'F' + row + '*(1-G' + row + ')');
          num('I', line.total, 'usd', 'H' + row + '*D' + row);
          num('J', line.krw, 'won', 'H' + row + '*$C$5');
          num('K', line.unit, 'won', 'ROUND(J' + row + '/(1-($E$5+$G$5))/$I$5,0)*$I$5');
        }
        num(last, line.amount, 'won', beforeLast + row + '*D' + row);
        finish(Math.max(height(line.sku, widths[1] - 5), height(line.desc, widths[2] - 7)));
      }
      start(); text('B', '구성 합계 (원)', 'totalLabel', beforeLast);
      num(last, plan.sum, 'sum', 'SUM(' + last + first + ':' + last + (row - 1) + ')');
      finish(31);
      start(); finish(9);
    }
    const cols = widths.map((w, i) => '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + w + '" customWidth="1"/>');
    const sheet = '<worksheet xmlns="' + sheetNS + '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      '<sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="' + (customer ? 95 : 80) + '">' +
      '<pane ySplit="' + header + '" topLeftCell="A' + (header+1) + '" activePane="bottomLeft" state="frozen"/>' +
      '</sheetView></sheetViews><cols>' + cols.join('') + '</cols><sheetData>' + rows.join('') + '</sheetData>' +
      '<mergeCells count="' + merges.length + '">' + merges.join('') + '</mergeCells>' +
      '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.5" header="0.2" footer="0.2"/>' +
      '<pageSetup paperSize="9" orientation="' + (customer ? 'portrait' : 'landscape') + '" fitToWidth="1" fitToHeight="0"/>' +
      '<headerFooter><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>';
    const workbook = '<workbook xmlns="' + sheetNS + '" xmlns:r="' + relNS + '"><sheets><sheet name="' + name +
      '" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">\'' +
      name + '\'!$' + header + ':$' + header + '</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">\'' +
      name + '\'!$B$2:$' + last + '$' + (row-1) + '</definedName></definedNames><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>';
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
