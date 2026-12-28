import json, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parent.parent
base=ROOT/'dist-fixture'
ART=ROOT/'test-artifacts'
ART.mkdir(exist_ok=True)
checks=[]
with sync_playwright() as p:
  executable=os.getenv('CHROMIUM_PATH') or ('/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None)
  browser=p.chromium.launch(executable_path=executable,headless=True)
  page=browser.new_page(viewport={'width':1440,'height':1100})
  errors=[];requests=[]
  page.on('pageerror',lambda e: errors.append(str(e)))
  page.on('request',lambda r: requests.append((r.method,r.url)))
  def offline_load():
   # Offline DOM test harness: network navigation is blocked by container policy.
   # This deliberately tests UI/state logic, NOT CSP, CDN delivery or ESM networking.
   import re
   html=(base/'index.html').read_text()
   html=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]+>', '', html)
   html=re.sub(r'<script[^>]*>.*?</script>', '', html)
   html=re.sub(r'<link[^>]+>', '', html)
   page.set_content(html)
   page.add_style_tag(content=(base/'styles.css').read_text())
   def module(name, imports, exports):
    code=(base/(name+'.mjs')).read_text()
    code=re.sub(r'^import .*?;\n','',code,flags=re.M)
    code=re.sub(r'\bexport (?=(?:async )?function|const)', '', code)
    return 'const '+name+'Module=(()=>{'+imports+code+';return {'+exports+'};})();'
   src=module('parser','', 'parseGroups,parseRequirements,LABELS,PORT_SPEEDS,quantity,splitRequirements')
   src+=module('matching','const {LABELS,PORT_SPEEDS,quantity,splitRequirements}=parserModule;', 'normalizeCatalogue,rankModels,formatNumber,registeredValue,reportText,materialQuestions,interpret,interpretations')
   src+=module('files','', 'extractFile')
   src+='const {parseGroups,LABELS,splitRequirements}=parserModule;const {normalizeCatalogue,rankModels,formatNumber,registeredValue,reportText,materialQuestions,interpret,interpretations}=matchingModule;const {extractFile}=filesModule;'
   src+=re.sub(r'^import .*?;\n','',(base/'app.mjs').read_text(),flags=re.M)
   fixture=json.loads((base/'data/catalogue.json').read_text())
   page.evaluate('(data)=>{window.fetch=async()=>({ok:true,json:async()=>data});}', fixture)
   page.evaluate('async()=>{'+src+'}')
   page.wait_for_function("!document.getElementById('parse').disabled")
  offline_load()
  # Check the selected local asset and alt text without making image requests from about:blank.
  def check_photo(container, model, family):
   image=container.locator('img.device-image')
   assert image.get_attribute('src')=='./platforms/'+family+'.png'
   assert model in image.get_attribute('alt')
  photo=page.locator('#results .result-card button.device-photo')
  page.click('#example');page.click('#parse');assert page.locator('#draft-count').inner_text()=='1개 그룹 · 수치 8개 · 별도 검토 0개';checks.append('example: 8 requirements')
  assert page.locator('#compare').is_enabled();page.click('#compare')
  assert page.locator('#results .candidate-name').inner_text()=='F5 r2600';checks.append('minimum tier candidate with human review')
  check_photo(photo,'r2600','r2000')
  dialog=page.locator('dialog#device-view')
  photo.click();dialog.wait_for(state='visible')
  check_photo(dialog,'r2600','r2000')
  page.keyboard.press('Escape');dialog.wait_for(state='hidden')
  checks.append('candidate photo opens the matching device and Escape closes the viewer')
  page.screenshot(path=str(ART/'ui-desktop.png'),full_page=True)
  page.locator('#draft input[type=number]').first.fill('1000');assert page.locator('#results').is_hidden();assert page.locator('#compare').is_enabled();checks.append('editing extraction invalidates previous result')
  page.fill('#requirements','L4 Throughput 20Gbps 이상 L7 Throughput 40Gbps 이상');page.click('#parse');page.click('#compare')
  assert page.locator('#results .candidate-name').inner_text()=='F5 r5600';checks.append('same-line L7 condition changes selected candidate')
  page.fill('#requirements','SSL TPS (RSA 2048bit) 10000 이상');page.click('#parse');assert page.locator('#draft input[type=number]').first.input_value()=='10000';page.click('#compare');assert page.locator('#results .candidate-name').inner_text()=='F5 r2800';checks.append('RSA key length not confused with TPS')
  page.fill('#requirements','SSL TPS 7000 이상 RSA 4096');page.click('#parse');page.click('#compare');assert '전체 수치 조건을 확인한 모델이 없습니다.' in page.locator('#results').inner_text();checks.append('RSA4096 not declared satisfied by RSA2048')
  page.fill('#requirements','L4 Throughput 20Gbps 이상 <img src=x onerror="window.injected=1">');page.click('#parse');page.click('#compare');assert page.evaluate('window.injected') is None;assert '전체 수치 조건을 확인한 모델이 없습니다.' in page.locator('#results').inner_text();checks.append('unparsed tail blocks candidate; HTML not executed')
  page.fill('#requirements','');page.set_input_files('#file',{'name':'rfq.csv','mimeType':'text/csv','buffer':'항목,요구규격,제품사양\nStorage,1TB 이상,480GB'.encode()});page.wait_for_function("document.getElementById('requirements').value.includes('Storage 1TB')");assert '480GB' not in page.locator('#requirements').input_value();page.click('#parse');assert page.locator('#draft input[type=number]').first.input_value()=='1000';checks.append('real CSV upload selects requirement not offered value')
  page.fill('#requirements','');page.select_option('#encoding','euc-kr');page.set_input_files('#file',{'name':'korean.txt','mimeType':'text/plain','buffer':'동시 커넥션 2,400만 CC 이상'.encode('cp949')});page.wait_for_function("document.getElementById('requirements').value.includes('2,400만')");page.click('#parse');assert page.locator('#draft input[type=number]').first.input_value()=='24000000';checks.append('real CP949 upload')
  page.fill('#requirements','로그서버(WAF)\nStorage 20TB 이상');page.click('#parse');page.click('#compare');assert 'rSeries ADC 후보 추천에서 제외' in page.locator('#results').inner_text();checks.append('log server not recommended as ADC')
  assert page.locator('#results .result-card img.device-image').count()==0
  checks.append('log server exclusions have no ADC photo')
  page.click('#example');page.click('#parse');page.click('#compare')
  with page.expect_download() as download:page.click('#export')
  assert download.value.suggested_filename=='rfq-review.json';data=json.loads(Path(download.value.path()).read_text());assert data['format']=='f5-rfq-review-v2';checks.append('local JSON export')
  page.set_input_files('#file',{'name':'unsupported.bin','mimeType':'application/octet-stream','buffer':b'x'});page.wait_for_function("document.getElementById('messages').textContent.includes('지원 형식')");assert page.locator('#results').is_hidden();checks.append('starting a file import clears stale previous results even on failure')
  page.set_viewport_size({'width':390,'height':844});offline_load();page.click('#example');page.click('#parse');assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth') is True;page.screenshot(path=str(ART/'ui-mobile.png'),full_page=True);checks.append('mobile layout contained')
  page.fill('#requirements','Memory 32GB 이상\nSSL TPS (RSA 4096) 7000 이상\nL4 Throughput 1000Gbps 이상')
  page.click('#parse');page.click('#compare')
  card=page.locator('#results .result-card')
  rows=card.locator(':scope > .scroll tbody tr:visible')
  for status in ['unknown','fail']:
   button=card.locator('button.result-stat.'+status)
   button.click()
   assert button.get_attribute('aria-pressed')=='true'
   assert rows.count()==1 and rows.first.get_attribute('class')==status
  card.get_by_role('button',name='전체 보기',exact=True).click()
  assert rows.count()==3
  checks.append('mobile status buttons filter and restore the comparison rows')
  page.fill('#requirements','SSL TPS (RSA 4096) 7000 이상');page.click('#parse');page.click('#compare')
  card.locator('button.result-stat.unknown').click()
  editor=rows.locator('.inline-editor');editor.locator('summary').click()
  editor.get_by_label('시험 기준',exact=True).select_option('rsa2048')
  editor.get_by_label('요구값 (TPS)',exact=True).fill('10000')
  editor.get_by_role('button',name='수정하고 다시 비교').click()
  outcome=card.locator('.inline-outcome')
  assert 'F5 r2600 → F5 r2800' in outcome.inner_text() and 'RSA 2048' in outcome.inner_text()
  assert outcome.evaluate('n=>n===document.activeElement') and page.locator('#requirements').input_value()=='SSL TPS (RSA 4096) 7000 이상'
  checks.append('inline basis and value edits rerank candidates and focus the local result')
  original='L4 Throughput 20Gbps 이상'
  page.fill('#requirements',original);page.click('#parse');page.click('#compare')
  assert card.locator('.candidate-name').inner_text()=='F5 r2600'
  card.locator('button.result-stat.pass').click()
  editor=rows.locator('.inline-editor')
  editor.locator('summary').click();editor.get_by_label('요구값 (Gbps)').fill('21')
  editor.get_by_role('button',name='수정하고 다시 비교').click()
  assert card.locator('.candidate-name').inner_text()=='F5 r2800'
  assert 'F5 r2600 → F5 r2800' in outcome.inner_text() and '25 Gbps' in outcome.inner_text()
  assert page.locator('#requirements').input_value()==original and outcome.evaluate('n=>n===document.activeElement')
  checks.append('raising a passing requirement in the mobile results reranks the candidate')
  card.get_by_role('button',name='전체 보기',exact=True).click()
  editor=card.locator('.difference-row .inline-editor')
  editor.locator('summary').click();editor.get_by_label('요구값 (Gbps)').fill('20')
  editor.get_by_role('button',name='수정하고 다시 비교').click()
  assert 'F5 r2800 → F5 r2600' in outcome.inner_text() and '수치상 충족' in outcome.inner_text()
  checks.append('lowering a failed requirement from the candidate comparison restores r2600')
  check_photo(photo,'r2600','r2000')
  editor=rows.locator('.inline-editor')
  editor.locator('summary').click();editor.get_by_label('요구값 (Gbps)').fill('90')
  editor.get_by_role('button',name='수정하고 다시 비교').click()
  assert card.locator('.candidate-name').inner_text()=='F5 r5600'
  check_photo(photo,'r5600','r5000')
  checks.append('changing 20 to 90 Gbps refreshes the mobile model and photo together')
  page.fill('#requirements','');page.select_option('#preset','conflict')
  page.click('#example');page.click('#parse');page.click('#compare')
  assert card.locator('.candidate-name').inner_text()=='F5 r2600'
  assert '비교용' in card.locator('.device-badge').inner_text()
  check_photo(photo,'r2600','r2000')
  checks.append('port conflict shows a comparison-only r2600 with its photo')
  page.fill('#requirements','[외부망]\nL4 Throughput 20Gbps 이상\n\n[내부망]\nL4 Throughput 1000Gbps 이상')
  active=page.locator('#progress [aria-current=step]')
  assert active.get_attribute('aria-controls')=='input-panel'
  page.click('#parse');assert active.get_attribute('aria-controls')=='draft'
  page.click('#compare');assert active.get_attribute('aria-controls')=='results'
  jumps=page.locator('#result-index button')
  assert jumps.count()==2 and 'F5 r2600' in jumps.first.inner_text()
  assert '전체 수치 충족 모델 없음' in jumps.last.inner_text() and 'F5 r' not in jumps.last.inner_text()
  jumps.last.click();assert card.last.locator('h3').evaluate('n=>n===document.activeElement')
  assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
  checks.append('mobile group shortcuts separate numeric candidates and failed comparisons')
  editor=card.first.locator(':scope > .scroll .inline-editor')
  editor.locator('summary').click();editor.get_by_label('요구값 (Gbps)').fill('21')
  editor.get_by_role('button',name='수정하고 다시 비교').click()
  assert 'F5 r2800' in jumps.first.inner_text() and '전체 수치 충족 모델 없음' in jumps.last.inner_text()
  page.locator('#progress [aria-controls=draft]').click()
  page.locator('#draft input[type=number]').first.fill('20')
  assert active.get_attribute('aria-controls')=='draft' and page.locator('#progress [aria-controls=results]').is_disabled()
  checks.append('editing updates the group overview and invalidates stale navigation')
  assert not errors,errors;assert not [r for r in requests if r[0]!='GET'],requests;assert not [r for r in requests if not r[1].startswith('http://127.0.0.1:8765')],requests;checks.append('offline DOM harness: no page errors')
  # Also exercise the deployable files at the project subpath. Every request is fulfilled
  # from the build directory or rejected, with no network or development server required.
  from urllib.parse import urlsplit
  dist=ROOT/'dist'
  app=browser.new_page(viewport={'width':1366,'height':820})
  app.on('pageerror',lambda e: errors.append(str(e)))
  def asset(route):
   url=urlsplit(route.request.url)
   if url.netloc!='127.0.0.1:8765' or not url.path.startswith('/RFQ/'):
    route.abort();return
   path=(dist/(url.path[5:] or 'index.html')).resolve()
   if not path.is_relative_to(dist) or not path.is_file():
    route.abort();return
   route.fulfill(path=path,**({'content_type':'text/javascript'} if path.suffix=='.mjs' else {}))
  app.route('**/*',asset)
  app.goto('http://127.0.0.1:8765/RFQ/')
  app.set_default_timeout(5000)
  app.check('#include-excluded')
  targets=[('r2600',7000),('r2800',15000),('r4600',30000),('r4800',45000),
           ('r5600',60000),('r5800',80000),('r5900',100000),('r10600',115000),('r10800',150000),
           ('r10900',200000),('r12600-DS',270000),('r12800-DS',335000),('r12900-DS',400000)]
  app.fill('#requirements','\n\n'.join(f'[{model}]\nSSL TPS (RSA 2048bit) {value} 이상' for model,value in targets))
  app.click('#parse');app.click('#compare')
  cards=app.locator('.result-card')
  assert cards.count()==len(targets)
  for i,(model,value) in enumerate(targets):
   result=cards.nth(i)
   assert result.locator('.candidate-name').inner_text()=='F5 '+model
   img=result.locator('.device-photo img')
   assert img.get_attribute('src')=='./platforms/'+model.split('-')[0][:-3]+'000.png'
   assert img.evaluate('async img=>{await img.decode();return img.naturalWidth>1000}')
  checks.append('13 production model results show the correct full-resolution chassis at /RFQ/')
  for width in [1366,1024,768,390,320]:
   app.set_viewport_size({'width':width,'height':820})
   assert app.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
   assert cards.first.locator('.device-photo img').evaluate('img=>img.width>220')
  for i in [0,2,4,7,10]:
   cards.nth(i).locator('button.device-photo').click()
   assert app.locator('#device-view .device-image').evaluate('async img=>{await img.decode();return img.naturalWidth>1000}')
   app.locator('#device-view summary').click()
   port_diagram=app.locator('#device-view .port-map img')
   port_diagram.wait_for(state='visible')
   assert port_diagram.evaluate('async img=>{await img.decode();return img.naturalWidth>1000}')
   app.click('#device-close')
  assert not errors,errors
  checks.append('five viewport widths, all series viewers and five port guides')
  # Synthetic data exercises the quote page without using a price list.
  assert app.locator('nav a[href="./quote/"]').count()==1
  assert cards.first.locator('a.quote-link').get_attribute('href')=='./quote/#r2600'
  app.goto('http://127.0.0.1:8765/RFQ/quote/index.html#r2600')
  assert app.input_value('#name')=='r2600' and app.input_value('.sku')==''
  assert not app.locator('#fee, #step').count()
  assert app.input_value('#fx')==app.input_value('#margin')==app.input_value('.list')==app.input_value('.dc')==''
  assert app.input_value('#reseller') in ('','0')
  assert app.is_disabled('#customer')
  app.fill('#quick','ltm')
  expect(app.locator('#quickList [role=option]')).to_have_count(15)
  expect(app.locator('#quickList [role=option]').first).to_contain_text('F5-BIG-LTM-R2600')
  assert '$' not in app.inner_text('#quickList')
  app.fill('#quick','Dns 2600')
  expect(app.locator('#quickList [role=option]')).to_have_count(1)
  app.press('#quick','ArrowDown')
  app.press('#quick','Enter')
  assert app.input_value('.sku')=='F5-BIG-DNS-R2600' and app.input_value('.list')==''
  app.fill('.sku','ltm')
  expect(app.locator('#rowList [role=option]')).to_have_count(15)
  app.locator('#rowList [role=option]').first.click()
  assert app.input_value('.sku')=='F5-BIG-LTM-R2600' and 'Local Traffic Manager' in app.input_value('.desc')
  assert app.input_value('.dc')=='' and app.input_value('.list')==''
  app.set_viewport_size({'width':360,'height':740})
  app.click('#families button[data-term="DNS"]')
  expect(app.locator('#quickList [role=option]')).to_have_count(15)
  assert app.evaluate('document.documentElement.scrollWidth<=innerWidth')
  app.fill('.sku','dns r2800')
  expect(app.locator('#rowList [role=option]')).to_have_count(1)
  assert app.locator('#rowResults').evaluate('n=>n.getBoundingClientRect().right<=innerWidth')
  app.press('.sku','Escape')
  expect(app.locator('#rowResults')).to_be_hidden()
  app.set_viewport_size({'width':1366,'height':820})
  checks.append('LTM/DNS quick search, in-row suggestions, keyboard and mobile display with no prices')
  for selector,value in [('#fx','1,300'),('#margin','10'),('#reseller','20'),('.sku','TEST-DEVICE'),('.list','1000'),('.dc','10')]:
   app.fill(selector,value)
  assert app.inner_text('#heroPrice')=='1,625,000원'
  app.select_option('#ha','as')
  app.click('#insert')
  app.fill('input.sku[data-row="1"]','TEST-SERVICE')
  app.check('input[data-link]')
  app.fill('input.rate','20')
  app.fill('input.dc[data-row="1"]','25')
  assert app.inner_text('#heroPrice')=='3,791,667원'
  assert app.inner_text('#grid').count('Sub-Total')==1
  for value in ['2,730,000','3,033,333','3,791,667']:
   expect(app.locator('#grid')).to_contain_text(value)
  app.click('#clone')
  app.fill('input.list[data-row="0"]','2000')
  assert app.inner_text('#heroPrice')=='7,583,333원'
  assert app.inner_text('#grid').count('Sub-Total')==2
  assert app.locator('#grid input.sku:enabled').count()==2
  for value in ['3,791,667','7,583,333']:
   expect(app.locator('#grid')).to_contain_text(value)
  app.select_option('#scope','all')
  app.click('#email')
  draft=app.input_value('#draft')
  assert 'TEST-SERVICE' in draft and '3,791,667' in draft and '7,583,333' in draft
  assert not any(word in draft for word in ('원가','마진','총판','환율','할인율'))
  app.click('#close')
  app.click('#preview')
  assert app.locator('#body .paper table').count()==2 and '원가' not in app.inner_text('#body')
  app.click('#close')
  for width in [320,390,768,1024,1366]:
   app.set_viewport_size({'width':width,'height':820})
   assert app.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
  from zipfile import ZipFile, ZIP_DEFLATED
  import io
  with app.expect_download() as download:app.click('#customer')
  with ZipFile(download.value.path()) as book:
   sheet=book.read('xl/worksheets/sheet1.xml').decode()
   assert not any(term in sheet for term in ('할인율','원가','마진','총판','Reseller','Net Total','List Total'))
   assert '7583333.33' in sheet and '3791666.66' in sheet
  with app.expect_download() as download:app.click('#internal')
  with ZipFile(download.value.path()) as book:
   sheet=book.read('xl/worksheets/sheet1.xml').decode()
   assert sheet.count('Sub-Total')==2 and '부대비용' not in sheet and 'ROUND(' not in sheet
   assert '총판 마진율' in sheet and '리셀러 마진율' in sheet
  with app.expect_download() as download:app.click('#save')
  saved=Path(download.value.path()).read_bytes()
  work=json.loads(saved)
  assert work['format']=='f5-bom-v2'
  assert work['state']['margin']==10 and work['state']['reseller']==20
  assert not {'fee','step'}.intersection(work['state'])
  dialogs=[]
  def handle_prompt(dialog):
   dialogs.append((dialog.type,dialog.message))
   print('Import dialog',dialog.type,dialog.message,flush=True)
   dialog.accept()
  app.on('dialog',handle_prompt)
  app.fill('#margin','90')
  assert app.is_enabled('#customer')  # Each margin is valid even if their sum exceeds 100%.
  app.fill('#reseller','100')
  assert app.is_disabled('#customer')
  app.fill('#reseller','0')
  app.fill('#margin','100')
  assert app.is_disabled('#customer')
  app.set_input_files('#file',{'name':'test.json','mimeType':'application/json','buffer':saved})
  expect(app.locator('#heroPrice')).to_have_text('3,791,667원')
  assert app.input_value('#margin')=='10' and app.input_value('#reseller')=='20'
  assert app.inner_text('#grid').count('Sub-Total')==2
  # The service net ratio applies to the base unit after its discount, before quantity.
  work['state']['plans'][0]['lines'][1].update(netRate=10,dc=None)
  app.set_input_files('#file',{'name':'linked.json','mimeType':'application/json','buffer':json.dumps(work).encode()})
  expect(app.locator('#heroPrice')).to_have_text('3,575,000원')
  checks.append('separate margins, unrounded subtotals, active model editing and v2 service net rate restore')
  # Tiny generated fixture for the original APM column layout.
  buf=io.BytesIO()
  with ZipFile(buf,'w',compression=ZIP_DEFLATED) as book:
   book.writestr('xl/workbook.xml','<workbook/>')
   fields={'G3':1300,'J3':0.99,'L3':0.10,'A5':'Product','B5':'Desc.','C5':'Qty','D5':'List Price','E5':'D/C','K5':'Base CCU','L5':'Max CCU','M5':'Max Access Sessions1','N5':'Max SWG','A6':'TEST-R9999-B','B6':'test','C6':1,'D6':1000,'E6':0.1}
   cells=''.join(f'<c r="{k}" t="inlineStr"><is><t>{v}</t></is></c>' if isinstance(v,str) else f'<c r="{k}"><v>{v}</v></c>' for k,v in fields.items())
   book.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row>'+cells+'</row></sheetData></worksheet>')
  app.set_input_files('#file',{'name':'test.xlsx','mimeType':'application/octet-stream','buffer':buf.getvalue()})
  expect(app.locator('#load')).to_be_enabled()
  expect(app.locator('#name')).to_have_value('r9999 Base')
  assert app.input_value('#name')=='r9999 Base',(app.input_value('#name'),dialogs,errors)
  # Historical J3 is ignored even when it would invalidate the old percentage sum.
  assert app.input_value('#margin')=='10' and app.input_value('#reseller') in ('0','20')
  app.fill('#reseller','0')
  assert app.inner_text('#heroPrice')=='1,300,000원'
  assert not errors,errors
  checks.append('empty quote, model hand-off, HA, support, comparison, email, print, customer workbook, JSON restore, local XLSX import')
  # Import a synthetic two-sheet catalogue, keep the draft unchanged until
  # the user applies the matched price, and require confirmation for zero.
  def sheet(rows):
   def cell(k,v):
    if isinstance(v,str):return f'<c r="{k}" t="inlineStr"><is><t>{v}</t></is></c>'
    return f'<c r="{k}"><v>{v}</v></c>'
   return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+''.join(
    '<row>'+''.join(cell(chr(65+j)+str(i),v) for j,v in enumerate(row) if v is not None)+'</row>' for i,row in enumerate(rows,1))+'</sheetData></worksheet>'
  headers=['Product Name: Product Name','Product Name: Marketing Description','Price List Price','Price List: Currency','Product Name: Percent of Standard List','Product Name: Discount Category','PRE SVC Level 1-3 Currency','PRE SVC Level 1-3','STD SVC Level 1-3 Currency','STD SVC Level 1-3','RMA 4 HR Currency','RMA 4 HR','RMA NBD Currency','RMA NBD','Product Name: Price List Header','Product Name: Price List Sub-Header']
  demo=[['test','TEST-R9999-B',2000,'Sample'],['Demo option','TEST-OPT',0,'Sample']]
  buf=io.BytesIO()
  with ZipFile(buf,'w',compression=ZIP_DEFLATED) as book:
   book.writestr('xl/workbook.xml','<workbook/>')
   book.writestr('xl/styles.xml','<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs><xf numFmtId="0"/></cellXfs></styleSheet>')
   book.writestr('xl/worksheets/sheet1.xml',sheet([['Demo Price List'],['Effective January 1, 2026'],['USD']]+demo))
   book.writestr('xl/worksheets/sheet2.xml',sheet([headers]+[[sku,desc,price,'USD',None,cat]+[None]*8+['Devices','Demo'] for desc,sku,price,cat in demo]))
  # Loading a price list after SKU selection fills only missing prices across plans.
  app.click('#clone')
  app.fill('input.list[data-row="0"]','')
  app.fill('input.qty[data-row="0"]','2')
  app.fill('input.dc[data-row="0"]','10')
  expect(app.locator('#linkPrices')).to_be_visible()
  app.click('#tabs button[data-plan="0"]')
  app.set_input_files('#file',{'name':'sample-catalog.xlsx','mimeType':'application/octet-stream','buffer':buf.getvalue()})
  expect(app.locator('#heading')).to_have_text('현재 구성안 정가 대조')
  assert app.inner_text('#heroPrice')=='1,300,000원'
  app.click('#buttons button.primary')
  expect(app.locator('#heroPrice')).to_have_text('2,600,000원')
  app.click('#tabs button[data-plan="1"]')
  expect(app.locator('input.list[data-row="0"]')).to_have_value('2000')
  expect(app.locator('input.dc[data-row="0"]')).to_have_value('10')
  expect(app.locator('input.qty[data-row="0"]')).to_have_value('2')
  expect(app.locator('#heroPrice')).to_have_text('5,200,000원')
  app.click('#tabs button[data-plan="0"]')
  app.fill('#quick','TEST-OPT')
  expect(app.locator('#quickList [role=option]')).to_have_count(1)
  expect(app.locator('#quickList')).to_contain_text('가격 확인 필요')
  app.fill('#quick','TEST-R9999')
  expect(app.locator('#quickList')).to_contain_text('$2,000.00')
  app.press('#quick','Escape')
  app.click('#searchBook');app.fill('#q','TEST-OPT')
  expect(app.locator('#hits')).to_contain_text('가격 확인 필요')
  app.click('#hits button')
  assert app.input_value('.list[data-row="1"]')=='' and app.is_disabled('#customer')
  assert not errors,errors
  checks.append('price list cross-check, opt-in refresh, SKU search and pending prices')
  # The other source is a local exported HTML. Its scripts and other settings
  # must never execute or be applied while extracting the catalogue.
  app.fill('input.sku[data-row="1"]','test-r9999-b')
  app.press('input.sku[data-row="1"]','Tab')
  expect(app.locator('input.list[data-row="1"]')).to_have_value('2000')
  app.fill('input.sku[data-row="1"]','sample-addon')
  app.fill('input.dc[data-row="1"]','10')
  data={'effective':'2026-01-01','fx':999,'catalog':[{'sku':'SAMPLE-ADDON','desc':'Accessory','list':100,'rate':None,'category':'Test','sub':'Sample','group':'Test'}]}
  html='<script>window.bad=true</script><script type="application/json" id="seed">'+json.dumps(data)+'</script>'
  app.set_input_files('#file',{'name':'sample.html','mimeType':'text/html','buffer':html.encode()})
  expect(app.locator('input.list[data-row="1"]')).to_have_value('100')
  assert app.input_value('#fx')=='1300' and app.input_value('input.dc[data-row="1"]')=='10'
  assert app.evaluate('window.bad') is None
  app.fill('#margin','')
  expect(app.locator('#metrics')).to_contain_text('$1,890.00')
  assert app.is_disabled('#customer')
  assert not errors,errors
  checks.append('exact SKU autofill before and after local XLSX or HTML import, preserves quantities and discounts')
  app.reload()
  app.click('#paste')
  app.fill('#rows','Model\tModel#\tQty\tList Price\tList Total\tDC\nDemo\tTEST-1\t2\t$1,000.00\t$2,000.00\t10%\n\tTEST-2\t1\t100\t100\t2%\n\tSub-Total\t\t\t$2,100.00\nAlternative\tTEST-3\t1\t123\t123\t0')
  app.click('#buttons button.primary')
  expect(app.locator('#sub0usd')).to_have_text('$1,898.00')
  expect(app.locator('#sub1usd')).to_have_text('$123.00')
  app.click('#grid [data-activate="1"]')
  assert app.input_value('.sku')=='TEST-3'
  app.click('#insert')
  app.fill('input.sku[data-row="1"]','TEST-SUPPORT')
  app.check('input[data-link]')
  app.fill('input.rate','30')
  app.check('input[data-netlink]')
  app.fill('input.netRate','10')
  expect(app.locator('#sub1usd')).to_have_text('$135.30')
  assert not errors,errors
  checks.append('grouped Excel paste, switch via model name and separate service net rate input')
  browser.close()
(ART/'browser-results.json').write_text(json.dumps({'passed':len(checks),'checks':checks,'scope':'Offline fixture harness and production build at /RFQ/ using local request interception. External CDN, PDF and XLSX not exercised.'},ensure_ascii=False,indent=2))
print(json.dumps({'passed':len(checks),'checks':checks},ensure_ascii=False,indent=2))
