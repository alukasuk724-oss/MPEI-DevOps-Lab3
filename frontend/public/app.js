(() => {
  'use strict';

  const API = '/api/v1';
  const PAGE_SIZE = 100;
  const MAX_PAGES = 20; // защита от бесконечной загрузки

  const $ = (id) => document.getElementById(id);
  const form = $('form');
  const statusEl = $('status');
  const listEl = $('list');
  const errorEl = $('form-error');
  const submitBtn = $('submit');

  let referenceTime = null;
  let lastRequestId = 0;

  const rub = new Intl.NumberFormat('ru-RU');
  const dateFmt = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
  });

  const pluralize = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  };

  async function getJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    let body = null;
    try { body = await res.json(); } catch (_) { /* не JSON */ }
    if (!res.ok) {
      const msg = body && body.error && body.error.message;
      throw new Error(msg ? `${msg} (HTTP ${res.status})` : `HTTP ${res.status}`);
    }
    return body;
  }

  function setStatus(text, isError = false) {
    statusEl.textContent = text;
    statusEl.classList.toggle('status-error', isError);
  }

  function showFormError(text) {
    errorEl.textContent = text || '';
    errorEl.hidden = !text;
  }

  // ---- чтение и проверка формы ----
  function readForm() {
    const people = Number($('people').value);
    const age = Number($('age').value);
    const budget = Number($('budget').value);

    if (!Number.isInteger(people) || people < 1) {
      return { error: 'Число участников — целое число не меньше 1.' };
    }
    if (!Number.isInteger(age) || age < 0 || age > 150) {
      return { error: 'Возраст — целое число от 0 до 150.' };
    }
    if (!Number.isInteger(budget) || budget < 0) {
      return { error: 'Бюджет — целое неотрицательное число рублей.' };
    }
    return {
      people, age, budget,
      genre: $('genre').value,
      sort: $('sort').value,
      upcoming: $('upcoming').checked,
    };
  }

  // ---- запрос подходящих событий ----
  // Фильтры считает сервер:
  //  tickets_min = число участников  -> хватает свободных мест
  //  age_max     = возраст младшего  -> age_rating <= возраст
  //  price_max   = бюджет / участники (с округлением вниз) -> сумма за все билеты в бюджете
  async function fetchEvents(p) {
    const events = [];
    let total = 0;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = new URLSearchParams({
        status: 'published',
        tickets_min: String(p.people),
        age_max: String(p.age),
        price_max: String(Math.floor(p.budget / p.people)),
        include: 'venue,artist',
        sort: p.sort,
        page: String(page),
        page_size: String(PAGE_SIZE),
      });
      if (p.genre) params.set('genre_code', p.genre);
      if (p.upcoming && referenceTime) params.set('starts_from', referenceTime);

      const data = await getJson(`${API}/events?${params}`);
      total = data.meta.total;
      events.push(...data.data);
      if (events.length >= total || data.data.length === 0) break;
    }
    return { events, total };
  }

  // ---- отрисовка ----
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderCard(ev, p, genres) {
    const total = ev.price_rub * p.people;
    const li = el('li', 'card');

    const head = el('div', 'card-head');
    head.append(el('h3', 'card-title', ev.title));
    head.append(el('span', 'badge', `${ev.age_rating}+`));
    li.append(head);

    const genre = genres.get(ev.genre_code) || ev.genre_code;
    const who = ev.artist ? ev.artist.name : '';
    li.append(el('p', 'card-sub', [genre, who].filter(Boolean).join(' · ')));

    const meta = el('dl', 'card-meta');
    const add = (k, v) => { meta.append(el('dt', null, k), el('dd', null, v)); };
    add('Когда', dateFmt.format(new Date(ev.starts_at)));
    if (ev.venue) add('Где', `${ev.venue.name}, ${ev.venue.formatted_address}`);
    add('Свободно мест', String(ev.available_tickets));
    add('Цена билета', ev.price_rub === 0 ? 'бесплатно' : `${rub.format(ev.price_rub)} ₽`);
    li.append(meta);

    const sum = el('p', 'card-total');
    sum.append(el('span', null, `${p.people} ${pluralize(p.people, 'билет', 'билета', 'билетов')}: `));
    sum.append(el('strong', null, total === 0 ? 'бесплатно' : `${rub.format(total)} ₽`));
    const left = p.budget - total;
    if (left > 0) sum.append(el('span', 'left', ` (останется ${rub.format(left)} ₽)`));
    li.append(sum);

    if (ev.description) li.append(el('p', 'card-desc', ev.description));
    return li;
  }

  function render(result, p, genres) {
    listEl.replaceChildren();
    // Подстраховка: ещё раз проверяем условия на клиенте.
    const fit = result.events.filter((e) =>
      e.available_tickets >= p.people &&
      e.age_rating <= p.age &&
      e.price_rub * p.people <= p.budget);

    if (fit.length === 0) {
      setStatus('Ничего не нашлось. Попробуйте увеличить бюджет, уменьшить число участников или снять фильтр по жанру.');
      return;
    }
    setStatus(`Найдено: ${fit.length} ${pluralize(fit.length, 'событие', 'события', 'событий')}.`);
    const frag = document.createDocumentFragment();
    fit.forEach((e) => frag.append(renderCard(e, p, genres)));
    listEl.append(frag);
  }

  // ---- инициализация ----
  const genres = new Map();

  async function init() {
    try {
      const [meta, genreCatalog] = await Promise.all([
        getJson(`${API}/meta`),
        getJson(`${API}/meta/genres`),
      ]);
      referenceTime = meta.reference_time;
      $('reference-note').textContent =
        `(относительно ${dateFmt.format(new Date(referenceTime))})`;

      const select = $('genre');
      genreCatalog.data.forEach((g) => {
        genres.set(g.code, g.name);
        const opt = document.createElement('option');
        opt.value = g.code;
        opt.textContent = g.name;
        select.append(opt);
      });

      submitBtn.disabled = false;
      setStatus('Заполните форму и нажмите «Подобрать события».');
    } catch (err) {
      setStatus(`Не удалось связаться с сервером: ${err.message}. Бэкенд, возможно, ещё запускается — обновите страницу через несколько секунд.`, true);
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showFormError('');
    const p = readForm();
    if (p.error) {
      showFormError(p.error);
      return;
    }

    const requestId = ++lastRequestId;
    submitBtn.disabled = true;
    listEl.replaceChildren();
    setStatus('Ищем…');
    try {
      const result = await fetchEvents(p);
      if (requestId !== lastRequestId) return;
      render(result, p, genres);
    } catch (err) {
      if (requestId !== lastRequestId) return;
      setStatus(`Ошибка при загрузке событий: ${err.message}`, true);
    } finally {
      if (requestId === lastRequestId) submitBtn.disabled = false;
    }
  });

  init();
})();
