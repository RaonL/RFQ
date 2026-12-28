(() => {
  'use strict';

  const MB = 1024 * 1024;
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const check = (ok, message = '손상되었거나 지원하지 않는 XLSX 파일입니다.') => {
    if (!ok) throw new Error(message);
  };

  // Only read the worksheet and string table. Never follow relationships or open links.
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
    check(sheets.length === 1, '견적 시트 한 개만 남긴 XLSX 파일을 선택하세요.');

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
    return { sheet: await xml(sheets[0]), strings: files.has(table) ? await xml(table) : null };
  }

  const elements = (node, tag) => node.getElementsByTagNameNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', tag);
  const text = node => Array.from(elements(node, 't'), t => t.textContent).join('').trim();
  const percent = n => Number((n * 100).toFixed(10));

  window.readQuoteXlsx = async file => {
    const { sheet, strings } = await workbook(file);
    const shared = strings ? Array.from(elements(strings, 'si'), text) : [];
    const cells = new Map();
    const rows = new Set();
    for (const cell of elements(sheet, 'c')) {
      const addr = cell.getAttribute('r');
      if (!/^[A-EK-N]\d+$/.test(addr) && addr !== 'G3' && addr !== 'J3') continue;
      check(!cells.has(addr));
      cells.set(addr, cell);
      if (/^[ACD]/.test(addr) && +addr.slice(1) > 5) rows.add(+addr.slice(1));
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
