(() => {
  'use strict';

  const MB = 1024 * 1024;
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const check = (ok, message = '손상되었거나 지원하지 않는 XLSX 파일입니다.') => {
    if (!ok) throw new Error(message);
  };

  // Never follow workbook relationships or open links.
  async function workbook(file) {
    check(file.size >= 22 && file.size <= 8 * MB, '8MB 이하의 XLSX 파일을 선택하세요.');
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    const u16 = i => view.getUint16(i, true);
    const u32 = i => view.getUint32(i, true);
    const bytes = (i, length) => new Uint8Array(buffer, i, length);
    let end = buffer.byteLength - 22;
    const first = Math.max(0, end - 65535);
    while (end >= first && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buffer.byteLength)) end--;
    check(end >= first && !u32(end + 4) && u16(end + 8) === u16(end + 10));
    let pos = u32(end + 16);
    const count = u16(end + 10);
    check(count <= 512 && pos + u32(end + 12) === end);
    const files = new Map();
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50 && !(u16(pos + 8) & 1));
      const length = u16(pos + 28);
      const next = pos + 46 + length + u16(pos + 30) + u16(pos + 32);
      check(next <= end);
      const name = utf8.decode(bytes(pos + 46, length));
      check(!files.has(name));
      files.set(name, pos);
      pos = next;
    }
    check(pos === end && files.has('xl/workbook.xml'));
    const sheets = [...files.keys()].filter(name => /^xl\/worksheets\/[^/]+\.xml$/.test(name));
    check(sheets.length === 1 || sheets.length === 2, '견적 시트 한 개 또는 Classic과 report가 있는 가격표를 선택하세요.');

    async function xml(name) {
      const entry = files.get(name);
      const method = u16(entry + 10);
      const compressed = u32(entry + 20);
      const size = u32(entry + 24);
      const header = u32(entry + 42);
      check(size > 0 && size <= 4 * MB && (method === 0 || method === 8));
      check(header + 30 <= entry && u32(header) === 0x04034b50 && u16(header + 8) === method);
      const start = header + 30 + u16(header + 26) + u16(header + 28);
      check(start + compressed <= u32(end + 16) && utf8.decode(bytes(header + 30, u16(header + 26))) === name);
      let data = bytes(start, compressed);
      if (method === 8) {
        let inflater;
        try { inflater = new DecompressionStream('deflate-raw'); }
        catch { throw new Error('XLSX를 읽으려면 최신 Chrome, Edge 또는 Safari를 사용하세요.'); }
        const reader = new Blob([data]).stream().pipeThrough(inflater).getReader();
        data = new Uint8Array(size);
        let offset = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (offset + chunk.value.length > size) {
            await reader.cancel();
            throw new Error('XLSX 압축 크기가 올바르지 않습니다.');
          }
          data.set(chunk.value, offset);
          offset += chunk.value.length;
        }
        check(offset === size);
      }
      check(data.length === size);
      let crc = -1;
      for (const b of data) {
        crc ^= b;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
      check((~crc >>> 0) === u32(entry + 16));
      const source = utf8.decode(data);
      check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source));
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      check(!doc.getElementsByTagNameNS('*', 'parsererror').length);
      return doc;
    }
    const table = 'xl/sharedStrings.xml';
    return {
      sheets: await Promise.all(sheets.map(xml)),
      strings: files.has(table) ? await xml(table) : null,
      styles: sheets.length === 2 && files.has('xl/styles.xml') ? await xml('xl/styles.xml') : null
    };
  }

  const elements = (node, tag) => node.getElementsByTagNameNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', tag);
  const text = node => Array.from(elements(node, 't'), t => t.textContent).join('').trim();
  const percent = n => Number((n * 100).toFixed(10));

  function table(sheet, shared, isPriceList) {
    const cells = new Map();
    const rows = new Set();
    for (const cell of elements(sheet, 'c')) {
      const addr = cell.getAttribute('r');
      if (isPriceList) {
        check(/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(addr));
        rows.add(+addr.match(/\d+$/)[0]);
      } else if (!/^[A-EK-N]\d+$/.test(addr) && addr !== 'G3' && addr !== 'J3') continue;
      check(!cells.has(addr));
      cells.set(addr, cell);
      if (!isPriceList && /^[ACD]/.test(addr) && +addr.slice(1) > 5) rows.add(+addr.slice(1));
    }
    function value(addr) {
      const cell = cells.get(addr);
      if (!cell) return '';
      check(!elements(cell, 'f').length, addr + ' 셀의 수식은 지원하지 않습니다. 값으로 붙여넣어 주세요.');
      const raw = elements(cell, 'v')[0]?.textContent.trim() || '';
      const type = cell.getAttribute('t');
      if (type === 'inlineStr') return text(cell);
      if (type === 's') {
        check(/^\d+$/.test(raw) && +raw < shared.length);
        return shared[+raw];
      }
      check(!type || type === 'n' || type === 'str', addr + ' 셀의 형식을 확인하세요.');
      return raw;
    }
    function number(addr, optional = false) {
      const raw = value(addr);
      if (optional && !raw) return null;
      check(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) && +raw <= Number.MAX_SAFE_INTEGER,
        addr + ' 셀에 0 이상의 숫자가 필요합니다.');
      return +raw;
    }
    return { cells, rows, value, number };
  }

  function priceList(tables, styles) {
    const headers = [
      'Product Name: Product Name', 'Product Name: Marketing Description', 'Price List Price',
      'Price List: Currency', 'Product Name: Percent of Standard List', 'Product Name: Discount Category',
      'PRE SVC Level 1-3 Currency', 'PRE SVC Level 1-3', 'STD SVC Level 1-3 Currency', 'STD SVC Level 1-3',
      'RMA 4 HR Currency', 'RMA 4 HR', 'RMA NBD Currency', 'RMA NBD',
      'Product Name: Price List Header', 'Product Name: Price List Sub-Header'
    ];
    const report = tables.find(t => t.value('A1') === headers[0]);
    const classic = tables.find(t => t !== report);
    check(report && /\bPrice List\b/i.test(classic.value('A1')) && /\bUSD\b/.test(classic.value('A3')),
      'Classic과 report가 포함된 USD 가격표인지 확인하세요.');
    headers.forEach((label, i) => {
      const col = String.fromCharCode(65 + i);
      check(report.value(col + '1') === label, 'report 시트의 ' + col + '열 제목을 확인하세요.');
    });
    const date = /^Effective ([A-Za-z]+) (\d{1,2}), (\d{4})$/i.exec(classic.value('A2'));
    const months = 'january february march april may june july august september october november december'.split(' ');
    const month = date ? months.indexOf(date[1].toLowerCase()) : -1;
    const day = date && new Date(Date.UTC(+date[3], month, +date[2]));
    check(month >= 0 && day.getUTCMonth() === month, 'Classic 시트에서 가격표 적용일을 확인할 수 없습니다.');
    const effective = day.toISOString().slice(0, 10);

    // Identify percentages from cell formatting as well as the report's rate
    // column. Small dollar prices can also be below one.
    const formats = styles && elements(styles, 'cellXfs')[0];
    check(formats, '가격표의 표시 형식을 확인할 수 없습니다.');
    const custom = new Map(Array.from(elements(styles, 'numFmt'), fmt => [fmt.getAttribute('numFmtId'), fmt.getAttribute('formatCode')]));
    const pct = Array.from(elements(formats, 'xf'), fmt => {
      const id = fmt.getAttribute('numFmtId');
      return id === '9' || id === '10' || /%/.test(custom.get(id) || '');
    });
    const index = new Map();
    const jump = /^HYPERLINK\("#Classic!"&CELL\("address",INDEX\(A\d+:A\d+,MATCH\(A\d+,A\d+:A\d+,0\)\)\),"Jump"\)$/i;
    for (const [addr, cell] of classic.cells) {
      const formula = elements(cell, 'f')[0];
      // Classic has navigation links in its index. Ignore them completely.
      if (formula) check(/^B\d+$/.test(addr) && jump.test(formula.textContent) &&
        !classic.value('C' + addr.slice(1)), 'Classic 시트의 ' + addr + ' 수식은 지원하지 않습니다.');
    }
    for (const r of classic.rows) {
      const cell = classic.cells.get('B' + r);
      if (cell && elements(cell, 'f').length) continue;
      const sku = classic.value('B' + r), raw = classic.value('C' + r);
      if (!sku && !raw || sku === 'Part Number' && raw === 'List Price') continue;
      check(sku && raw && !index.has(sku.toUpperCase()), 'Classic ' + r + '행의 SKU 누락 또는 중복을 확인하세요.');
      const style = +(classic.cells.get('C' + r).getAttribute('s') || 0);
      check(typeof pct[style] === 'boolean');
      index.set(sku.toUpperCase(), {
        price: raw === 'Estimate' ? null : classic.number('C' + r),
        isRate: pct[style], desc: classic.value('A' + r), category: classic.value('D' + r)
      });
    }
    for (const [addr, cell] of report.cells) {
      check(!elements(cell, 'f').length, 'report 시트의 ' + addr + ' 수식은 지원하지 않습니다.');
    }
    const catalog = [];
    for (const r of report.rows) {
      if (r === 1) continue;
      const v = col => report.value(col + r);
      const sku = v('A'), desc = v('B'), category = v('F'), group = v('O'), sub = v('P');
      if (!sku && !desc && !v('C') && !v('D') && !v('E')) continue;
      const key = sku.toUpperCase();
      check(/^[A-Z0-9][A-Z0-9_.+-]{0,99}$/i.test(sku) && index.has(key),
        'report ' + r + '행의 SKU가 중복되었거나 Classic에 없습니다.');
      const ref = index.get(key);
      index.delete(key);
      check(desc && desc === ref.desc && category && category === ref.category && group && sub,
        'report ' + r + '행의 설명과 분류를 확인하세요.');
      check(v('D') === 'USD' && ['G','I','K','M'].every(col => !v(col) || v(col) === 'USD'),
        'report ' + r + '행의 통화가 USD가 아닙니다.');
      const rawPrice = v('C') === 'Estimate' ? null : report.number('C' + r);
      const fraction = report.number('E' + r, true) || 0;
      check(fraction <= 1 && (fraction ? rawPrice === 0 && ref.isRate && ref.price === fraction
        : ref.price === rawPrice && (!rawPrice || !ref.isRate)),
        'report ' + r + '행과 Classic의 USD 정가 또는 요율이 일치하지 않습니다.');
      catalog.push({ sku, desc, list: rawPrice || null, rate: fraction ? percent(fraction) : null, category, group, sub });
    }
    check(catalog.length && !index.size, '가격표 두 시트의 SKU 목록이 일치하지 않습니다.');
    return { catalog, effective };
  }

  window.readQuoteXlsx = async file => {
    const { sheets, strings, styles } = await workbook(file);
    const shared = strings ? Array.from(elements(strings, 'si'), text) : [];
    if (sheets.length === 2) return priceList(sheets.map(sheet => table(sheet, shared, true)), styles);
    const { cells, rows, value, number } = table(sheets[0], shared, false);
    const headers = { A:'product', B:'desc', C:'qty', D:'listprice', E:'dc', K:'baseccu', L:'maxccu', M:'maxaccesssessions', N:'maxswg' };
    for (const [col, label] of Object.entries(headers)) {
      check(value(col + '5').toLowerCase().replace(/[\s./\d]/g, '') === label,
        '5행의 ' + col + '열 제목을 확인하세요. APM 견적 양식만 지원합니다.');
    }
    const fx = number('G3'), fee = percent(number('J3')), margin = percent(number('L3'));
    check(fx > 0 && fee + margin < 100, '환율(G3)은 양수여야 하고 부대비용(J3)과 마진율(L3)의 합은 100% 미만이어야 합니다.');
    const bundles = [];
    let bundle, deviceRow;
    for (const row of [...rows].sort((a, b) => a - b)) {
      const sku = value('A' + row);
      if ((!sku || /\s/.test(sku)) && !value('C' + row) && !value('D' + row)) continue; // footer notes
      check(/^[\w.+-]{1,100}$/.test(sku), row + '행의 제품 코드를 확인하세요.');
      const desc = value('B' + row);
      const qty = number('C' + row);
      const dc = percent(number('E' + row));
      check(desc && desc.length <= 1000 && Number.isInteger(qty) && qty > 0 && dc <= 100,
        row + '행의 설명, 수량, 할인율을 확인하세요.');
      const device = /-(R\d{4,5})-([BM])$/i.exec(sku);
      let kind = 'other';
      if (device) {
        const model = device[1].toLowerCase();
        const base = device[2].toUpperCase() === 'B';
        const edition = base ? 'Base' : 'Max';
        const ccu = number((base ? 'K' : 'L') + row, true);
        const sessions = number('M' + row, true), swg = number('N' + row, true);
        bundle = { name: model + ' ' + edition, model, edition, ccu, sessions, swg, lines: [] };
        bundles.push(bundle);
        deviceRow = row;
        kind = 'hw';
      } else if (/-SVC-/i.test(sku)) kind = 'service';
      else if (/-UPG-(AC|DC)-/i.test(sku) || /power supply/i.test(desc)) kind = 'power';
      else check(!/-BIG-APM-/i.test(sku), row + '행에 지원하지 않는 장비 모델이 있습니다.');
      check(bundle, row + '행의 장비 모델과 Base/Max 구분을 확인하세요.');
      // Never evaluate workbook code or trust cached results. Only a service
      // percentage multiplied by its own device's list price can be derived.
      const price = cells.get('D' + row);
      const formula = price && elements(price, 'f')[0];
      let list, rate = null;
      if (formula) {
        const match = /^\$?D\$?(\d+)\s*\*\s*(\d+(?:\.\d+)?)%$/i.exec(formula.textContent.trim());
        check(kind === 'service' && match && +match[1] === deviceRow && +match[2] <= 100,
          'D' + row + ' 셀에는 직접 입력한 단가 또는 해당 장비 정가 × 서비스 요율만 사용할 수 있습니다.');
        rate = +match[2];
        list = Number((bundle.lines[0].list * rate / 100).toFixed(10));
      } else list = number('D' + row);
      bundle.lines.push({ kind, sku, desc, qty, list, dc, rate });
    }
    check(bundles.length, '불러올 장비가 없습니다.');
    return { fx, fee, margin, bundles };
  };
})();
