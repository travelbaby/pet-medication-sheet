(() => {
  'use strict';

  const TIMES = ['朝', '昼', '晩', '寝る前'];
  const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
  // 28日は旧形式の共有リンクを復元するために対応を残す。
  const SUPPORTED_DAY_COUNTS = [7, 14, 21, 28];
  const THEMES = {
    orange: '#e07a4a',
    green: '#5b9a68',
    blue: '#4a86c5',
    pink: '#d96a8b',
    purple: '#8a6fc9',
    brown: '#9a6b4f'
  };
  const PET_ICONS = {
    dog: 'images/dog.svg',
    cat: 'images/cat.svg',
    paw: 'images/paw.svg'
  };
  const MAX_SHARE_LENGTH = 16000;
  const MAX_PHOTO_DIMENSION = 768;
  const PRINT_COLUMNS = { landscape: 8, portrait: 5 };
  const EMPTY_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  const get = (id) => document.getElementById(id);
  const form = get('formCard');
  const meds = get('meds');
  const template = get('medTemplate');
  const sheet = get('sheet');

  if (!form || !meds || !template || !sheet) return;

  let medicationId = 0;
  let currentTheme = 'orange';
  let generatedState = null;
  let photoData = '';
  let photoRequest = 0;
  let photoSourceUrl = '';
  let analyticsEnabled = false;
  let calendarDate = null;

  // 計測前に共有データをURLから除去し、旧形式のリンクも復元できるようにする。
  function readShareLink() {
    const url = new URL(location.href);
    const hash = url.hash.startsWith('#d=') ? url.hash.slice(3) : null;
    const query = url.searchParams.get('d');
    const encoded = hash ?? query;

    if (encoded !== null) {
      url.searchParams.delete('d');
      if (hash !== null) url.hash = '';

      try {
        history.replaceState(history.state, '', url.href);
      } catch {
        analyticsEnabled = false;
      }
    }
    return encoded;
  }

  function startAnalytics() {
    // 共有内容を含むURLを計測タグに渡さない。
    const url = new URL(location.href);
    if (url.origin !== 'https://travelbaby.github.io' || !['/pet-medication-sheet/', '/pet-medication-sheet/index.html'].includes(url.pathname) || url.searchParams.has('d') || url.hash.startsWith('#d=')) {
      return;
    }

    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-PL88FFGP';
    document.head.appendChild(script);
    analyticsEnabled = true;
  }

  function track(event) {
    if (analyticsEnabled && Array.isArray(window.dataLayer)) {
      window.dataLayer.push({ event });
    }
  }

  // 日付はタイムゾーンに依存しない暦日として扱う。
  function parseDate(value, allowMonth = false) {
    const match = /^(\d{4})([/-])(\d{1,2})(?:\2(\d{1,2}))?$/.exec(value);
    if (!match || (!allowMonth && !match[4])) return null;

    const year = Number(match[1]);
    const month = Number(match[3]);
    const day = Number(match[4] ?? 1);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);

    if (year < 1 || date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return null;
    }
    return date;
  }

  function formatDateInput(year, month, day) {
    const parts = [String(year).padStart(4, '0'), String(month).padStart(2, '0')];
    if (day !== undefined) parts.push(String(day).padStart(2, '0'));
    return parts.join('/');
  }

  // コピーされた曜日も受け付け、実際の曜日はシート生成時に計算する。
  function normalizeDateInput(value, allowMonth = false, today = new Date()) {
    const text = value.normalize('NFKC').trim()
      .replace(/\s*\([日月火水木金土](?:曜(?:日)?)?\)?$/, '')
      .replace(/\s*[日月火水木金土]曜日$/, '').trim();

    const fullDate = /^(\d{4})(\d{2})(\d{2})?$/.exec(text) ||
      /^(\d{4})[./-](\d{1,2})(?:[./-](\d{1,2}))?$/.exec(text) ||
      /^(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?$/.exec(text);
    if (fullDate && (allowMonth || fullDate[3])) {
      return formatDateInput(fullDate[1], fullDate[2], fullDate[3]);
    }

    const shortDate = /^(\d{1,2})[./-](\d{1,2})$/.exec(text) ||
      /^(\d{1,2})月(\d{1,2})日$/.exec(text) ||
      /^(\d{2})(\d{2})$/.exec(text);
    const shortMonth = allowMonth ? /^(\d{1,2})月?$/.exec(text) : null;
    const short = shortDate || shortMonth;
    if (!short) return text;

    const month = Number(short[1]);
    const day = short[2] === undefined ? undefined : Number(short[2]);
    if (month < 1 || month > 12 || (day !== undefined && (day < 1 || day > 31))) return text;

    // 年の省略時は次に来る日付（1か月の場合は対象月）の年を表示する。
    const currentMonth = today.getMonth() + 1;
    const nextYear = month < currentMonth ||
      (!allowMonth && month === currentMonth && day < today.getDate());
    const year = today.getFullYear() + Number(nextYear);
    return formatDateInput(year, month, day);
  }

  function normalizeStartDate() {
    const field = get('startDate');
    const allowMonth = get('days').value === 'month';
    field.value = normalizeDateInput(field.value, allowMonth);
    const date = parseDate(field.value, allowMonth);

    const notice = get('dateInputNotice');
    const invalid = field.value !== '' && !date;
    notice.textContent = invalid ? '日付を確認してください。カレンダーからも選べます。' : '';
    notice.hidden = !invalid;
  }

  function setDatePickerOpen(open, returnFocus = false) {
    get('datePickerPanel').hidden = !open;
    const button = get('datePickerButton');
    button.setAttribute('aria-expanded', String(open));
    if (returnFocus) button.focus({ preventScroll: true });
  }

  function todayDate() {
    const now = new Date();
    return parseDate(formatDateInput(now.getFullYear(), now.getMonth() + 1, now.getDate()));
  }

  function calendarDateValue(date) {
    return formatDateInput(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  function positionDateCalendar() {
    const panel = get('datePickerPanel');
    if (panel.hidden) return;
    panel.classList.remove('p-form__calendar--right');
    if (panel.getBoundingClientRect().right > document.documentElement.clientWidth - 12) {
      panel.classList.add('p-form__calendar--right');
    }
  }

  function renderDateCalendar(focusDay = false) {
    const firstDay = new Date(calendarDate.getTime());
    firstDay.setUTCDate(1);
    const lastDay = new Date(firstDay.getTime());
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    const year = calendarDate.getUTCFullYear();
    const month = calendarDate.getUTCMonth();
    const title = year + '年' + (month + 1) + '月';
    if (get('calendarMonth').textContent !== title) get('calendarMonth').textContent = title;
    get('calendarPrev').disabled = year === 1 && month === 0;
    get('calendarNext').disabled = year === 9999 && month === 11;

    const selected = parseDate(get('startDate').value, get('days').value === 'month');
    const selectedValue = selected ? calendarDateValue(selected) : '';
    const today = calendarDateValue(todayDate());
    const body = get('calendarDays');
    body.replaceChildren();
    const offset = firstDay.getUTCDay();
    const dayCount = lastDay.getUTCDate();
    const cellCount = Math.ceil((offset + dayCount) / 7) * 7;
    let row;

    for (let index = 0; index < cellCount; index += 1) {
      if (index % 7 === 0) row = body.insertRow();
      const cell = row.insertCell();
      const day = index - offset + 1;
      if (day < 1 || day > dayCount) continue;

      const date = addDays(firstDay, day - 1);
      const value = calendarDateValue(date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'p-form__calendar-day';
      button.dataset.calendarDate = value;
      button.textContent = String(day);
      button.tabIndex = day === calendarDate.getUTCDate() ? 0 : -1;
      button.setAttribute('aria-label', title + day + '日（' + WEEKDAYS[date.getUTCDay()] + '）');
      button.setAttribute('aria-pressed', String(value === selectedValue));
      if (value === today) button.setAttribute('aria-current', 'date');
      cell.appendChild(button);
    }

    positionDateCalendar();
    if (focusDay) body.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  }

  function changeCalendarMonth(step, focusDay = false) {
    const next = new Date(calendarDate.getTime());
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + step);
    if (next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return;

    const last = new Date(next.getTime());
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(calendarDate.getUTCDate(), last.getUTCDate()));
    calendarDate = next;
    renderDateCalendar(focusDay);
  }

  function selectCalendarDate(value) {
    const field = get('startDate');
    const previous = field.value;
    field.value = value;
    normalizeStartDate();
    setDatePickerOpen(false, true);
    if (previous !== field.value) markDraftChanged();
  }

  function toggleDatePicker() {
    const open = get('datePickerPanel').hidden;
    setDatePickerOpen(open);
    if (!open) return;

    normalizeStartDate();
    calendarDate = parseDate(get('startDate').value, get('days').value === 'month') || todayDate();
    renderDateCalendar(true);
    const panel = get('datePickerPanel');
    if (panel.getBoundingClientRect().bottom > window.innerHeight) {
      panel.scrollIntoView({ block: 'nearest' });
    }
  }

  function handleCalendarKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setDatePickerOpen(false, true);
      return;
    }
    if (!event.target.closest('[data-calendar-date]')) return;

    const movements = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -calendarDate.getUTCDay(),
      End: 6 - calendarDate.getUTCDay()
    };
    if (Object.hasOwn(movements, event.key)) {
      event.preventDefault();
      const next = addDays(calendarDate, movements[event.key]);
      if (next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return;
      calendarDate = next;
      renderDateCalendar(true);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      changeCalendarMonth(event.key === 'PageUp' ? -1 : 1, true);
    }
  }

  function addDays(date, days) {
    const result = new Date(date.getTime());
    result.setUTCDate(result.getUTCDate() + days);
    return result;
  }

  function formatDate(date) {
    return date.getUTCFullYear() + '/' + (date.getUTCMonth() + 1) + '/' + date.getUTCDate();
  }

  function getSchedule(state) {
    const isMonth = state.days === 'month';
    if (!isMonth && !SUPPORTED_DAY_COUNTS.includes(state.days)) return null;

    const start = state.start ? parseDate(state.start, isMonth) : null;
    if (state.start && !start) return null;

    // 日付未入力の場合は、手書き用の空欄を用意する。
    if (!start) {
      return { start: null, end: null, days: isMonth ? 31 : state.days };
    }

    if (isMonth) {
      start.setUTCDate(1);
      const end = new Date(start.getTime());
      end.setUTCMonth(end.getUTCMonth() + 1, 0);
      return { start, end, days: end.getUTCDate() };
    }

    const end = addDays(start, state.days - 1);
    if (end.getUTCFullYear() > 9999) return null;
    return { start, end, days: state.days };
  }

  function renumberMedications() {
    [...meds.children].forEach((row, index) => {
      row.querySelector('.p-medication__title').textContent = 'お薬 ' + (index + 1);
      row.querySelector('[data-remove-med]').setAttribute('aria-label', 'お薬 ' + (index + 1) + ' を削除');
    });
  }

  function addMedication(data, focus = false) {
    const row = template.content.firstElementChild.cloneNode(true);
    medicationId += 1;

    const name = row.querySelector('.p-medication__name');
    const amount = row.querySelector('.p-medication__amount');
    name.id = 'medName-' + medicationId;
    amount.id = 'medAmount-' + medicationId;
    row.querySelector('[data-label="medName"]').htmlFor = name.id;
    row.querySelector('[data-label="medAmount"]').htmlFor = amount.id;

    if (data) {
      name.value = data.name;
      amount.value = data.amount;
      row.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.checked = data.times.includes(checkbox.value);
      });
    }

    meds.appendChild(row);
    renumberMedications();
    if (focus) name.focus();
  }

  function updatePetType(focus = false) {
    const isOther = get('petType').value === 'その他';
    get('petTypeOtherWrap').hidden = !isOther;
    if (isOther && focus) get('petTypeOther').focus();
  }

  function applyTheme(theme) {
    if (!Object.hasOwn(THEMES, theme)) return;
    currentTheme = theme;
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll('.p-theme__swatch').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.theme === theme));
    });

    // テーマはシートにも即時反映されるので共有データの色も更新する。
    if (generatedState) generatedState.theme = theme;
  }

  function collectState() {
    return {
      version: 1,
      name: get('petName').value.trim(),
      type: get('petType').value,
      typeOther: get('petType').value === 'その他' ? get('petTypeOther').value.trim() : '',
      start: get('startDate').value.trim(),
      days: get('days').value === 'month' ? 'month' : Number(get('days').value),
      memo: get('memo').value.trim(),
      theme: currentTheme,
      icon: get('petIcon').value,
      orientation: get('printOrientation').value,
      meds: [...meds.children].map((row) => ({
        name: row.querySelector('.p-medication__name').value.trim(),
        amount: row.querySelector('.p-medication__amount').value.trim(),
        times: [...row.querySelectorAll('input[type="checkbox"]:checked')].map((checkbox) => checkbox.value)
      }))
    };
  }

  function clearError() {
    get('formError').hidden = true;
    form.querySelectorAll('[aria-invalid="true"]').forEach((field) => {
      field.removeAttribute('aria-invalid');
      const descriptions = (field.getAttribute('aria-describedby') || '').split(' ')
        .filter((id) => id && id !== 'formError');
      if (descriptions.length) field.setAttribute('aria-describedby', descriptions.join(' '));
      else field.removeAttribute('aria-describedby');
      field.setCustomValidity('');
    });
  }

  function showError(message, field) {
    const error = get('formError');
    error.textContent = message;
    error.hidden = false;
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      const description = field.getAttribute('aria-describedby');
      field.setAttribute('aria-describedby', [description, 'formError'].filter(Boolean).join(' '));
      field.focus();
      if (field.willValidate) {
        field.setCustomValidity(message);
        field.reportValidity();
      }
    }
    return false;
  }

  function markDraftChanged() {
    clearError();
    get('draftNotice').hidden = !generatedState;
    get('sheetDraftNotice').hidden = !generatedState;
  }

  function createCell(row, tag, content, className) {
    const cell = document.createElement(tag);
    cell.textContent = content;
    if (className) cell.className = className;
    row.appendChild(cell);
    return cell;
  }

  // 入力値をHTMLとして解釈させず、すべてテキストとして出力する。
  function createTable(schedule, columns, printContext = '') {
    const table = document.createElement('table');
    table.className = 'p-sheet__table';
    const thead = table.createTHead();
    if (printContext) {
      // 印刷で改ページされても、ペット名と期間が見出しと一緒に繰り返される。
      const contextRow = thead.insertRow();
      contextRow.className = 'p-sheet__print-context';
      createCell(contextRow, 'td', printContext).colSpan = columns.length + 2;
    }
    const header = thead.insertRow();
    createCell(header, 'th', '日付').scope = 'col';

    columns.forEach((column) => {
      const heading = createCell(header, 'th', '');
      heading.scope = 'col';
      const time = document.createElement('span');
      time.className = 'p-sheet__time';
      time.textContent = column.time;
      heading.appendChild(time);
      const medication = document.createElement('span');
      medication.className = 'p-sheet__med-name';
      medication.textContent = [column.name, column.name && column.amount ? '（' + column.amount + '）' : column.amount].join('');
      heading.appendChild(medication);
      if (!column.time && !column.name && !column.amount) {
        heading.setAttribute('aria-label', '記入用の投薬欄');
      }
    });
    createCell(header, 'th', '体調メモ').scope = 'col';

    const body = table.createTBody();
    for (let index = 0; index < schedule.days; index += 1) {
      const date = schedule.start ? addDays(schedule.start, index) : null;
      const row = body.insertRow();
      const label = date ? (date.getUTCMonth() + 1) + '/' + date.getUTCDate() +
        '（' + WEEKDAYS[date.getUTCDay()] + '）' : '';
      const dateCell = createCell(row, 'th', label);
      dateCell.scope = 'row';
      if (!date) dateCell.setAttribute('aria-label', '日付記入欄 ' + (index + 1));
      columns.forEach(() => createCell(row, 'td', '□', 'p-sheet__check'));
      createCell(row, 'td', '');
    }

    return table;
  }

  function getColumns(state) {
    // 時間を選択していない薬にも、時間を手書きできる列を作る。
    const columns = state.meds.flatMap((medication) =>
      (medication.times.length ? medication.times : ['']).map((time) =>
        ({ time, name: medication.name, amount: medication.amount }))
    );
    return columns.length ? columns : [{ time: '', name: '', amount: '' }];
  }

  function renderPrintTables(state, schedule, columns) {
    // 印刷時は列数を制限して、日付・薬名が用紙の外にはみ出さないようにする。
    const limit = PRINT_COLUMNS[state.orientation];
    const printTables = get('printTables');
    printTables.replaceChildren();
    const groupCount = Math.ceil(columns.length / limit);
    const context = [
      state.name ? state.name + 'の投薬チェックシート' : '投薬チェックシート',
      schedule.start ? formatDate(schedule.start) + ' ～ ' + formatDate(schedule.end) : schedule.days + '日分（日付記入欄）'
    ].join(' ／ ');
    for (let index = 0; index < columns.length; index += limit) {
      const group = document.createElement('div');
      group.className = 'p-sheet__print-group';
      const printContext = groupCount > 1
        ? context + ' ／ 投薬欄 ' + (Math.floor(index / limit) + 1) + '/' + groupCount
        : schedule.days > 14 ? context : '';
      group.appendChild(createTable(schedule, columns.slice(index, index + limit), printContext));
      printTables.appendChild(group);
    }
  }

  function renderTables(state, schedule) {
    const columns = getColumns(state);
    get('sheetTable').replaceChildren(createTable(schedule, columns));
    renderPrintTables(state, schedule, columns);
  }

  function updateScrollNote() {
    const tableWrap = get('sheetTable');
    const overflow = tableWrap.scrollWidth > tableWrap.clientWidth;
    get('scrollNote').hidden = !overflow;
    tableWrap.tabIndex = overflow ? 0 : -1;
  }

  function setPhoto(image, source) {
    image.hidden = !source;
    image.src = source || EMPTY_IMAGE;
  }

  function generateSheet({ focus = true, count = true } = {}) {
    if (get('generate').disabled) return false;
    clearError();
    normalizeStartDate();
    const state = collectState();
    const schedule = getSchedule(state);
    if (!schedule) {
      return showError('開始日を確認してください。カレンダーで選ぶか、空欄にして手書き用のシートを作れます。', get('startDate'));
    }
    setDatePickerOpen(false);

    const type = state.type === 'その他' ? state.typeOther || state.type : state.type;
    get('sheetTitle').textContent = (state.name ? state.name + 'の' : '') + '投薬チェックシート';
    const period = (state.days === 'month' ? '1か月・' : '') + schedule.days + '日分';
    const dates = schedule.start ? formatDate(schedule.start) + ' ～ ' + formatDate(schedule.end) : '';
    get('sheetMeta').textContent = [type, period, dates].filter(Boolean).join(' ／ ');
    get('sheetMemo').textContent = state.memo;
    get('sheetMemoWrap').hidden = false;
    const sheetPhoto = get('sheetPhoto');
    sheetPhoto.alt = photoData ? 'ペットの写真' : '';
    setPhoto(sheetPhoto, photoData || PET_ICONS[state.icon] || '');
    sheet.dataset.orientation = state.orientation;
    renderTables(state, schedule);

    generatedState = state;
    sheet.hidden = false;
    get('restoreNotice').hidden = true;
    get('sheetRestoreNotice').hidden = true;
    get('draftNotice').hidden = true;
    get('sheetDraftNotice').hidden = true;
    get('shareStatus').hidden = true;
    get('manualShare').hidden = true;
    updateScrollNote();

    if (focus) {
      get('sheetTitle').focus({ preventScroll: true });
      sheet.scrollIntoView();
    }
    if (count) track('generate_sheet');
    return true;
  }

  function encodeState(state) {
    const bytes = new TextEncoder().encode(JSON.stringify(state));
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeState(encoded) {
    if (!encoded || encoded.length > MAX_SHARE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
      throw new Error('Invalid share data');
    }
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

    // URL内の値は信頼せず、旧形式を含め構造を検証する。
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        (state.version !== undefined && state.version !== 1) ||
        !['name', 'type', 'typeOther', 'start', 'memo'].every((key) => typeof state[key] === 'string') ||
        !['', '犬', '猫', 'その他'].includes(state.type) ||
        (state.days !== 'month' && !SUPPORTED_DAY_COUNTS.includes(Number(state.days))) ||
        !Array.isArray(state.meds) ||
        !state.meds.every((medication) =>
          medication && typeof medication.name === 'string' &&
          typeof medication.amount === 'string' && Array.isArray(medication.times) &&
          medication.times.every((time) => TIMES.includes(time)))) {
      throw new Error('Invalid share structure');
    }

    const theme = typeof state.theme === 'string' ? state.theme :
      Object.keys(THEMES).find((key) => THEMES[key] === state.theme?.accent);

    return {
      version: 1,
      name: state.name,
      type: state.type,
      typeOther: state.typeOther,
      start: state.start.trim(),
      days: state.days === 'month' ? 'month' : Number(state.days),
      memo: state.memo,
      theme: Object.hasOwn(THEMES, theme) ? theme : 'orange',
      icon: Object.hasOwn(PET_ICONS, state.icon) ? state.icon : '',
      orientation: Object.hasOwn(PRINT_COLUMNS, state.orientation) ? state.orientation : 'landscape',
      meds: state.meds.map((medication) => ({
        name: medication.name,
        amount: medication.amount,
        times: TIMES.filter((time) => medication.times.includes(time))
      }))
    };
  }

  function showShareStatus(message) {
    const status = get('shareStatus');
    status.textContent = message;
    status.hidden = false;
  }

  async function shareSheet() {
    if (!generatedState) return;
    get('manualShare').hidden = true;
    const encoded = encodeState(generatedState);

    if (encoded.length > MAX_SHARE_LENGTH) {
      showShareStatus('共有リンクに収まらないため、印刷・PDF保存をご利用ください。');
      return;
    }

    const url = new URL(location.href);
    url.search = '';
    url.hash = 'd=' + encoded;
    track('share_link');

    try {
      await navigator.clipboard.writeText(url.href);
      showShareStatus('共有リンクをコピーしました。LINEなどで渡せます。');
    } catch {
      get('manualShareUrl').value = url.href;
      get('manualShare').hidden = false;
      showShareStatus('以下のリンクを選択してコピーしてください。');
      get('manualShareUrl').focus();
      get('manualShareUrl').select();
    }
  }

  function restoreSheet(encoded) {
    if (encoded === null) return;
    const notice = get('restoreNotice');
    const successNotice = get('sheetRestoreNotice');
    notice.hidden = true;
    successNotice.hidden = true;
    let state;
    try {
      state = decodeState(encoded);
    } catch {
      notice.textContent = generatedState
        ? '共有リンクを読み込めませんでした。表示中のシートは変更されていません。'
        : '共有リンクを読み込めませんでした。リンクを取得し直してください。';
      notice.hidden = false;
      notice.scrollIntoView({ block: 'nearest' });
      return;
    }

    get('petName').value = state.name;
    get('petType').value = state.type;
    get('petTypeOther').value = state.typeOther;
    updatePetType();
    get('startDate').value = state.start;
    const daysSelect = get('days');
    const legacyOption = daysSelect.querySelector('option[value="28"]');
    if (state.days === 28 && !legacyOption) {
      daysSelect.add(new Option('4週間（旧共有リンク）', '28'));
    } else if (state.days !== 28 && legacyOption) {
      legacyOption.remove();
    }
    daysSelect.value = String(state.days);
    get('memo').value = state.memo;
    get('petIcon').value = state.icon;
    updateIconPreview();
    get('printOrientation').value = state.orientation;
    applyTheme(state.theme);
    clearPhoto();
    meds.replaceChildren();
    state.meds.forEach((medication) => addMedication(medication));

    // 旧形式のリンクで不正な日付が入力されていた場合は、修正を促す。
    generatedState = null;
    sheet.hidden = true;
    const restored = generateSheet({ focus: false, count: false });
    if (restored) {
      successNotice.hidden = false;
      sheet.scrollIntoView();
    } else {
      notice.textContent = '共有リンクを復元しました。開始日を確認して、シートを作成してください。';
      notice.hidden = false;
    }
  }

  function releasePhotoSource(source = photoSourceUrl) {
    if (!source) return;
    URL.revokeObjectURL(source);
    if (source === photoSourceUrl) photoSourceUrl = '';
  }

  function clearPhoto() {
    photoRequest += 1;
    releasePhotoSource();
    photoData = '';
    get('petPhoto').value = '';
    setPhoto(get('photoPreview'), '');
    get('removePhoto').hidden = true;
    get('photoNotice').textContent = '写真は端末内で軽量化して使用します。共有リンクには含まれません。';
    setPhotoLoading(false);
  }

  function setPhotoLoading(loading) {
    const button = get('generate');
    button.disabled = loading;
    button.textContent = loading ? '写真を読み込み中…' : 'シートを作る';
    button.setAttribute('aria-busy', String(loading));
  }

  function updateIconPreview() {
    setPhoto(get('iconPreview'), PET_ICONS[get('petIcon').value] || '');
  }

  function loadPhoto(file) {
    const request = ++photoRequest;
    releasePhotoSource();
    photoData = '';
    setPhoto(get('photoPreview'), '');
    get('removePhoto').hidden = !file;
    if (!file) {
      get('photoNotice').textContent = '写真は端末内で軽量化して使用します。共有リンクには含まれません。';
      setPhotoLoading(false);
      return;
    }

    setPhotoLoading(true);
    const fail = () => {
      if (request !== photoRequest) return;
      clearPhoto();
      get('photoNotice').textContent = '写真を読み込めませんでした。JPEGやPNGなど、対応する画像を選び直してください。';
    };

    get('photoNotice').textContent = '写真を読み込み、軽量化しています。';
    const image = new Image();
    let source;
    try {
      source = URL.createObjectURL(file);
      photoSourceUrl = source;
    } catch {
      fail();
      return;
    }

    image.onerror = () => {
      releasePhotoSource(source);
      fail();
    };
    image.onload = () => {
      try {
        if (request !== photoRequest) return;
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        if (!width || !height) throw new Error('Invalid image size');

        const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable');

        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        // WebP対応ブラウザで軽量化し、非対応ブラウザではPNGにフォールバックする。
        const resizedPhoto = canvas.toDataURL('image/webp', 0.85);
        if (!resizedPhoto.startsWith('data:image/')) throw new Error('Invalid resized image');
        photoData = resizedPhoto;
        setPhoto(get('photoPreview'), photoData);
        get('photoNotice').textContent = '写真を軽量化して読み込みました。共有リンクには含まれません。';
        setPhotoLoading(false);
      } catch {
        fail();
      } finally {
        releasePhotoSource(source);
      }
    };
    image.src = source;
  }

  // イベントの登録と初期表示
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    generateSheet();
  });

  form.addEventListener('input', markDraftChanged);
  form.addEventListener('change', markDraftChanged);
  get('startDate').addEventListener('input', (event) => {
    const notice = get('dateInputNotice');
    notice.textContent = '';
    notice.hidden = true;
    if (!event.isComposing && (event.inputType === 'insertFromPaste' || /^\d{8}$/.test(event.target.value.normalize('NFKC').trim()))) {
      normalizeStartDate();
    }
  });
  get('startDate').addEventListener('blur', normalizeStartDate);
  get('days').addEventListener('change', normalizeStartDate);
  get('datePickerButton').addEventListener('click', toggleDatePicker);
  get('calendarPrev').addEventListener('click', () => changeCalendarMonth(-1));
  get('calendarNext').addEventListener('click', () => changeCalendarMonth(1));
  get('calendarToday').addEventListener('click', () => selectCalendarDate(calendarDateValue(todayDate())));
  get('calendarClear').addEventListener('click', () => selectCalendarDate(''));
  get('calendarDays').addEventListener('click', (event) => {
    const button = event.target.closest('[data-calendar-date]');
    if (button) selectCalendarDate(button.dataset.calendarDate);
  });
  get('datePickerPanel').addEventListener('keydown', handleCalendarKey);
  get('datePickerButton').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !get('datePickerPanel').hidden) handleCalendarKey(event);
  });
  document.addEventListener('pointerdown', (event) => {
    const panel = get('datePickerPanel');
    if (!panel.hidden && !panel.contains(event.target) && !get('datePickerButton').contains(event.target)) {
      setDatePickerOpen(false);
    }
  });
  get('addMed').addEventListener('click', () => {
    addMedication(null, true);
    markDraftChanged();
  });

  meds.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-med]');
    if (!button) return;
    const row = button.closest('.p-medication');
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    renumberMedications();
    markDraftChanged();
    (next?.querySelector('.p-medication__name') || get('addMed')).focus();
  });

  get('petType').addEventListener('change', () => updatePetType(true));
  document.querySelectorAll('.p-theme__swatch').forEach((button) => {
    button.addEventListener('click', () => applyTheme(button.dataset.theme));
  });

  get('petPhoto').addEventListener('change', (event) => loadPhoto(event.target.files[0]));
  get('petIcon').addEventListener('change', updateIconPreview);
  get('removePhoto').addEventListener('click', () => {
    clearPhoto();
    get('photoNotice').textContent = '写真を削除しました。';
    markDraftChanged();
    get('petPhoto').focus();
  });

  get('printBtn').addEventListener('click', () => {
    if (!generatedState) return;
    track('print_sheet');
    window.print();
  });
  get('printOrientation').addEventListener('change', (event) => {
    if (!generatedState) return;
    generatedState.orientation = event.target.value;
    sheet.dataset.orientation = generatedState.orientation;
    renderPrintTables(generatedState, getSchedule(generatedState), getColumns(generatedState));
  });
  get('shareBtn').addEventListener('click', shareSheet);

  window.addEventListener('resize', updateScrollNote);
  window.addEventListener('resize', positionDateCalendar);
  window.addEventListener('hashchange', () => restoreSheet(readShareLink()));

  get('startDate').value = calendarDateValue(todayDate());
  normalizeStartDate();
  addMedication();
  const incomingLink = readShareLink();
  restoreSheet(incomingLink);
  startAnalytics();
})();
