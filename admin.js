let csrfToken = "";
let currentView = "overview";

const loginView = document.querySelector("#login-view");
const adminShell = document.querySelector("#admin-shell");
const loginForm = document.querySelector("#login-form");
const loginStatus = document.querySelector("#login-status");
const viewTitle = document.querySelector("#view-title");
const viewContent = document.querySelector("#view-content");

async function api(url, options = {}) {
  const request = {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
    },
  };
  const response = await fetch(url, request);
  let data = {};
  try {
    data = await response.json();
  } catch {}
  if (response.status === 401) {
    showLogin();
  }
  if (!response.ok) {
    throw new Error(data.error || "Не удалось выполнить действие");
  }
  return data;
}

function showLogin() {
  adminShell.hidden = true;
  loginView.hidden = false;
  csrfToken = "";
}

function showAdmin(login) {
  loginView.hidden = true;
  adminShell.hidden = false;
  document.querySelector("#current-user").textContent = login;
  openView("overview");
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginStatus.textContent = "Выполняется вход...";
  const form = new FormData(loginForm);
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        login: form.get("login"),
        password: form.get("password"),
      }),
    });
    csrfToken = data.csrfToken;
    loginForm.reset();
    showAdmin(data.login);
  } catch (error) {
    loginStatus.textContent = error.message;
  }
});

document.querySelector("#logout").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } finally {
    showLogin();
  }
});

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => openView(button.dataset.view));
});

function setActiveView(view) {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
}

async function openView(view) {
  currentView = view;
  setActiveView(view);
  const titles = {
    overview: "Обзор",
    leads: "Заявки",
    clients: "Клиенты",
    services: "Услуги",
    types: "Типы конструкций",
    calculator: "Калькулятор стоимости",
    areas: "Зоны выезда",
    settings: "Настройки",
    media: "Медиатека",
  };
  viewTitle.textContent = titles[view];
  viewContent.innerHTML = "<p role=\"status\">Загрузка...</p>";

  try {
    if (view === "overview") await renderOverview();
    if (view === "leads") await renderLeads();
    if (view === "clients") await renderClients();
    if (view === "services") await renderServices();
    if (view === "types") await renderTypes();
    if (view === "calculator") await renderCalculator();
    if (view === "areas") await renderAreas();
    if (view === "settings") await renderSettings();
    if (view === "media") await renderMedia();
  } catch (error) {
    viewContent.innerHTML = `<p role="alert">${escapeHtml(error.message)}</p>`;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatDateDmy(value) {
  const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value ?? "");
}

async function renderOverview() {
  const data = await api("/api/admin/overview");
  viewContent.innerHTML = `
    <div class="overview-grid">
      <div class="metric"><strong>${data.newLeads}</strong><span>Новые заявки</span></div>
      <div class="metric"><strong>${data.leads}</strong><span>Всего заявок</span></div>
      <div class="metric"><strong>${data.services}</strong><span>Услуг</span></div>
      <div class="metric"><strong>${data.areas}</strong><span>Зон выезда</span></div>
    </div>
  `;
}

async function renderLeads(status = "") {
  const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await api(`/api/admin/leads${suffix}`);
  const statusLabels = {
    new: "Новая",
    in_progress: "В работе",
    done: "Завершена",
    archived: "Архив",
  };
  const rows = data.items.length
    ? data.items.map((lead) => `
        <tr>
          <td>${escapeHtml(formatDateDmy(lead.created_at))}</td>
          <td>${escapeHtml(lead.name)}</td>
          <td>${escapeHtml(lead.phone)}</td>
          <td>${lead.scenario === "measure" ? "Нужен замер" : "Есть размеры"}</td>
          <td>${statusLabels[lead.status] || escapeHtml(lead.status)}</td>
          <td><button type="button" data-lead-detail="${lead.id}">Подробнее</button></td>
        </tr>
      `).join("")
    : '<tr><td colspan="6">Заявок пока нет.</td></tr>';

  viewContent.innerHTML = `
    <div class="toolbar">
      <p>Заявки сохраняются в админке. XLSX включает все заявки и список клиентов.</p>
      <button type="button" class="primary" id="download-lead-export">Скачать XLSX</button>
    </div>
    <p class="export-status" id="lead-export-status" role="status" aria-live="polite"></p>
    <div class="filter">
      <label>Статус
        <select id="lead-status">
          <option value="">Все</option>
          <option value="new">Новые</option>
          <option value="in_progress">В работе</option>
          <option value="done">Завершённые</option>
          <option value="archived">Архив</option>
        </select>
      </label>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Дата</th><th>Имя</th><th>Телефон</th><th>Сценарий</th><th>Статус</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;

  bindWorkbookDownload("download-lead-export", "lead-export-status");
  document.querySelector("#lead-status").value = status;
  document.querySelector("#lead-status").addEventListener("change", (event) => renderLeads(event.target.value));
  document.querySelectorAll("[data-lead-detail]").forEach((button) => {
    button.addEventListener("click", () => renderLeadDetail(Number(button.dataset.leadDetail)));
  });
}

async function renderClients() {
  const data = await api("/api/admin/clients");
  const rows = data.items.length
    ? data.items.map((client) => `
        <tr>
          <td>${escapeHtml(client.name)}</td>
          <td>${escapeHtml(client.phone)}</td>
          <td>${client.request_count}</td>
          <td>${escapeHtml(formatDateDmy(client.last_request_at))}</td>
        </tr>
      `).join("")
    : '<tr><td colspan="4">Клиентов пока нет. Они появятся после первой заявки.</td></tr>';

  viewContent.innerHTML = `
    <div class="toolbar">
      <p>Контакты объединяются по номеру телефона; имя берётся из последней заявки.</p>
      <button type="button" class="primary" id="download-clients-export">Скачать XLSX</button>
    </div>
    <p class="export-status" id="clients-export-status" role="status" aria-live="polite"></p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Имя</th><th>Телефон</th><th>Заявок</th><th>Последнее обращение</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;

  bindWorkbookDownload("download-clients-export", "clients-export-status");
}

function bindWorkbookDownload(buttonId, statusId) {
  const button = document.querySelector(`#${buttonId}`);
  const status = document.querySelector(`#${statusId}`);
  button.addEventListener("click", async () => {
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = "Готовим файл…";
    status.dataset.state = "";
    status.textContent = "Формируем XLSX со всеми заявками и клиентами.";

    try {
      const response = await fetch("/api/admin/leads/export.xlsx", {
        credentials: "same-origin",
      });
      if (response.status === 401) {
        showLogin();
        return;
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Не удалось сформировать XLSX-файл.");
      }
      const contentType = response.headers.get("Content-Type") || "";
      if (!contentType.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) {
        throw new Error("Сервер вернул файл в неподдерживаемом формате.");
      }

      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = "zayavki-i-klienty.xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      status.textContent = "Файл сформирован и скачивается.";
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  });
}

async function renderLeadDetail(id) {
  const data = await api(`/api/admin/leads/${id}`);
  const lead = data.item;
  viewContent.innerHTML = `
    <button type="button" data-back-leads>Назад к заявкам</button>
    <div class="editor editor-spaced">
      <label>Имя<input value="${escapeHtml(lead.name)}" disabled></label>
      <label>Телефон<input value="${escapeHtml(lead.phone)}" disabled></label>
      <label>Населённый пункт или адрес<input value="${escapeHtml(lead.location)}" disabled></label>
      <label>Тип задачи<input value="${escapeHtml(lead.service)}" disabled></label>
      <label>Комментарий<textarea disabled>${escapeHtml(lead.comment)}</textarea></label>
      <label>Сценарий<input value="${lead.scenario === "measure" ? "Нужен замер" : "Есть размеры"}" disabled></label>
      <label>Статус
        <select id="detail-status">
          <option value="new">Новая</option>
          <option value="in_progress">В работе</option>
          <option value="done">Завершена</option>
          <option value="archived">Архив</option>
        </select>
      </label>
      ${data.attachments.length ? `<p>Вложения: ${data.attachments.map((item) => `<a href="/api/admin/attachments/${item.id}" target="_blank" rel="noopener">${escapeHtml(item.original_name)}</a>`).join(", ")}</p>` : "<p>Вложений нет</p>"}
      <button type="button" class="primary" id="save-lead-status">Сохранить статус</button>
    </div>
  `;
  document.querySelector("#detail-status").value = lead.status;
  document.querySelector("[data-back-leads]").addEventListener("click", () => renderLeads());
  document.querySelector("#save-lead-status").addEventListener("click", async () => {
    await api(`/api/admin/leads/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: document.querySelector("#detail-status").value }),
    });
    await renderLeads();
  });
}

async function renderServices() {
  const data = await api("/api/admin/services");
  viewContent.innerHTML = `
    <div class="toolbar">
      <p>Услуги в списке и редакторе.</p>
      <button type="button" class="primary" id="new-service">Новая услуга</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Название</th><th>Статус</th><th>Порядок</th><th></th></tr></thead>
        <tbody>${data.items.map((item) => `
          <tr>
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml(item.status)}</td>
            <td>${item.sort_order}</td>
            <td><button type="button" data-edit-service="${item.id}">Редактировать</button></td>
          </tr>
        `).join("")}</tbody>
      </table>
    </div>
  `;
  document.querySelector("#new-service").addEventListener("click", () => renderServiceEditor());
  document.querySelectorAll("[data-edit-service]").forEach((button) => {
    button.addEventListener("click", async () => {
      const result = await api(`/api/admin/services/${button.dataset.editService}`);
      renderServiceEditor(result.item);
    });
  });
}

function renderServiceEditor(item = null) {
  viewContent.innerHTML = `
    <button type="button" data-back-services>Назад к услугам</button>
    <form class="editor editor-spaced" id="service-editor">
      <label>Название<input name="name" required value="${escapeHtml(item?.name || "")}"></label>
      <label>Slug<input name="slug" required value="${escapeHtml(item?.slug || "")}"></label>
      <label>Краткое описание<textarea name="short_description">${escapeHtml(item?.short_description || "")}</textarea></label>
      <label>Основной текст<textarea name="body">${escapeHtml(item?.body || "")}</textarea></label>
      <label>H1<input name="h1" value="${escapeHtml(item?.h1 || "")}"></label>
      <label>SEO title<input name="seo_title" value="${escapeHtml(item?.seo_title || "")}"></label>
      <label>SEO description<textarea name="seo_description">${escapeHtml(item?.seo_description || "")}</textarea></label>
      <label>Изображение или путь<input name="image_path" value="${escapeHtml(item?.image_path || "")}"></label>
      <label>Статус
        <select name="status">
          <option value="draft">Черновик</option>
          <option value="published">Опубликовано</option>
          <option value="archived">Архив</option>
        </select>
      </label>
      <label>Порядок<input name="sort_order" type="number" value="${item?.sort_order ?? 0}"></label>
      <div class="editor-actions">
        <button type="submit" class="primary">Сохранить</button>
        ${item ? '<button type="button" class="danger" id="archive-service">Архивировать</button>' : ""}
      </div>
      <p class="status" id="service-status" role="status"></p>
    </form>
  `;
  const form = document.querySelector("#service-editor");
  form.elements.status.value = item?.status || "draft";
  document.querySelector("[data-back-services]").addEventListener("click", renderServices);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const statusElement = document.querySelector("#service-status");
    statusElement.textContent = "Сохраняется...";
    const formData = new FormData(form);
    const body = Object.fromEntries(formData.entries());
    body.sort_order = Number(body.sort_order);
    try {
      if (item) {
        await api(`/api/admin/services/${item.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        await api("/api/admin/services", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
      await renderServices();
    } catch (error) {
      statusElement.textContent = error.message;
    }
  });

  document.querySelector("#archive-service")?.addEventListener("click", async () => {
    if (!confirm("Архивировать услугу?")) return;
    await api(`/api/admin/services/${item.id}`, { method: "DELETE" });
    await renderServices();
  });
}

async function renderTypes() {
  const data = await api("/api/admin/types");
  viewContent.innerHTML = `
    <div class="toolbar">
      <p>Типы конструкций создаются только для подтверждённых сущностей.</p>
      <button type="button" class="primary" id="new-type">Новый тип</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Название</th><th>Цена</th><th>Статус</th><th></th></tr></thead>
        <tbody>${data.items.map((item) => `
          <tr>
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml(item.price_value || item.price_mode)}</td>
            <td>${escapeHtml(item.status)}</td>
            <td><button type="button" class="danger" data-delete-type="${item.id}">Архивировать</button></td>
          </tr>
        `).join("")}</tbody>
      </table>
    </div>
  `;
  document.querySelector("#new-type").addEventListener("click", () => renderTypeEditor());
  document.querySelectorAll("[data-delete-type]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Архивировать тип конструкции?")) return;
      await api(`/api/admin/types/${button.dataset.deleteType}`, { method: "DELETE" });
      await renderTypes();
    });
  });
}

async function renderCalculator(initialConfig = null) {
  const data = initialConfig
    ? { config: initialConfig, error: "" }
    : await api("/api/admin/calculator");
  let config = data.config;
  const profileRows = () => config.profiles.map((profile, index) => `
    <article class="calculator-admin-row">
      <div class="calculator-admin-row-heading">
        <strong>Система ${index + 1}</strong>
        ${config.profiles.length > 1 ? `<button type="button" class="danger" data-remove-config-row="profiles" data-index="${index}">Удалить</button>` : ""}
      </div>
      <label>Название<input data-config-path="profiles.${index}.name" value="${escapeHtml(profile.name)}" required maxlength="100"></label>
      <label>Описание<input data-config-path="profiles.${index}.description" value="${escapeHtml(profile.description)}" maxlength="180"></label>
      <div class="calculator-admin-fields">
        <label>Цена профиля за м², ₽
          <input type="number" min="0" max="100000000" step="1" data-nullable="true" data-config-path="profiles.${index}.pricePerM2" value="${profile.pricePerM2 ?? ""}">
        </label>
        <label>Коэффициент системы
          <input type="number" min="0.1" max="10" step="0.01" data-config-path="profiles.${index}.multiplier" value="${profile.multiplier}">
        </label>
      </div>
    </article>
  `).join("");
  const namedRows = (key, title, { multiplier = false, panes = false } = {}) => `
    <section class="calculator-admin-group">
      <div class="calculator-admin-group-heading">
        <div><h3>${title}</h3><p>${multiplier ? "Коэффициент умножает базовую стоимость окна." : "Настройте подпись и доплату для каждого пункта."}</p></div>
        <button type="button" data-add-config-row="${key}" ${config[key].length >= 20 ? "disabled" : ""}>Добавить</button>
      </div>
      <div class="calculator-admin-rows">
        ${config[key].map((item, index) => `
          <article class="calculator-admin-row">
            <div class="calculator-admin-row-heading">
              <strong>${escapeHtml(item.name)}</strong>
              ${config[key].length > 1 ? `<button type="button" class="danger" data-remove-config-row="${key}" data-index="${index}">Удалить</button>` : ""}
            </div>
            <label>Название<input data-config-path="${key}.${index}.name" value="${escapeHtml(item.name)}" required maxlength="100"></label>
            <div class="calculator-admin-fields">
              ${panes ? `<label>Секций окна<input type="number" min="1" max="4" step="1" data-config-path="${key}.${index}.panes" value="${item.panes}"></label>` : ""}
              ${multiplier
                ? `<label>Коэффициент<input type="number" min="0.1" max="10" step="0.01" data-config-path="${key}.${index}.multiplier" value="${item.multiplier}"></label>`
                : `<label>Доплата, ₽${key === "options" ? " за окно" : " за услугу"}
                    <input type="number" min="0" max="100000000" step="1" data-nullable="true" data-config-path="${key}.${index}.price" value="${item.price ?? ""}">
                    <span class="calculator-admin-hint">Пусто — пункт недоступен на сайте; 0 — без доплаты.</span>
                  </label>`
              }
            </div>
          </article>
        `).join("")}
      </div>
    </section>
  `;

  viewContent.innerHTML = `
    <div class="calculator-admin-intro">
      <p>По умолчанию здесь заданы примерные тестовые тарифы для проверки расчётов. Это не прайс компании: замените суммы на согласованные цены перед использованием с клиентами.</p>
      <p><strong>Формула:</strong> площадь окна × цена профиля за м² × коэффициенты профиля, типа окна, стеклопакета и дома + выбранные опции. Дополнительные услуги прибавляются один раз к заказу.</p>
      ${data.error ? `<p role="alert">${escapeHtml(data.error)}</p>` : ""}
    </div>
    <form class="editor calculator-admin-editor" id="calculator-editor">
      <label class="calculator-admin-toggle">
        <input type="checkbox" data-config-enabled ${config.enabled ? "checked" : ""}>
        Показывать калькулятор на сайте
      </label>

      <section class="calculator-admin-group">
        <h3>Допустимые размеры проёма</h3>
        <div class="calculator-admin-fields">
          <label>Минимальная ширина, мм<input type="number" min="250" max="5000" step="10" data-config-path="minWidth" value="${config.minWidth}" required></label>
          <label>Максимальная ширина, мм<input type="number" min="250" max="5000" step="10" data-config-path="maxWidth" value="${config.maxWidth}" required></label>
          <label>Минимальная высота, мм<input type="number" min="250" max="5000" step="10" data-config-path="minHeight" value="${config.minHeight}" required></label>
          <label>Максимальная высота, мм<input type="number" min="250" max="5000" step="10" data-config-path="maxHeight" value="${config.maxHeight}" required></label>
        </div>
      </section>

      <section class="calculator-admin-group">
        <div class="calculator-admin-group-heading">
          <div><h3>Профильные системы</h3><p>Базовая цена вводится за квадратный метр. Коэффициент позволяет учитывать различия комплектаций.</p></div>
          <button type="button" data-add-config-row="profiles" ${config.profiles.length >= 20 ? "disabled" : ""}>Добавить систему</button>
        </div>
        <div class="calculator-admin-rows">${profileRows()}</div>
      </section>

      ${namedRows("windowTypes", "Типы окна", { multiplier: true, panes: true })}
      ${namedRows("glazing", "Варианты стеклопакета", { multiplier: true })}
      ${namedRows("houseTypes", "Типы дома", { multiplier: true })}
      ${namedRows("options", "Дополнительные опции")}
      ${namedRows("services", "Дополнительные услуги")}

      <div class="editor-actions">
        <button type="submit" class="primary">Сохранить калькулятор</button>
      </div>
      <p class="status" id="calculator-status" role="status" aria-live="polite"></p>
    </form>
  `;

  const form = document.querySelector("#calculator-editor");
  const readDraft = () => {
    const draft = structuredClone(config);
    draft.enabled = form.querySelector("[data-config-enabled]").checked;
    delete draft.testRates;
    form.querySelectorAll("[data-config-path]").forEach((input) => {
      const path = input.dataset.configPath.split(".");
      let value = input.value;
      if (input.type === "number") {
        value = input.value.trim() === "" && input.dataset.nullable
          ? null
          : Number(input.value);
      }
      if (path.length === 1) {
        draft[path[0]] = value;
      } else {
        draft[path[0]][Number(path[1])][path[2]] = value;
      }
    });
    return draft;
  };

  form.addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-config-row]");
    const removeButton = event.target.closest("[data-remove-config-row]");
    if (!addButton && !removeButton) return;
    config = readDraft();
    if (addButton) {
      const key = addButton.dataset.addConfigRow;
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const rows = {
        profiles: { id, name: "Новая система", description: "", pricePerM2: null, multiplier: 1 },
        windowTypes: { id, name: "Новый тип окна", panes: 1, multiplier: 1 },
        glazing: { id, name: "Новый стеклопакет", multiplier: 1 },
        houseTypes: { id, name: "Новый тип дома", multiplier: 1 },
        options: { id, name: "Новая опция", price: null },
        services: { id, name: "Новая услуга", price: null },
      };
      config[key].push(rows[key]);
    } else {
      const key = removeButton.dataset.removeConfigRow;
      config[key].splice(Number(removeButton.dataset.index), 1);
    }
    renderCalculator(config);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.querySelector("#calculator-status");
    const draft = readDraft();
    status.textContent = "Сохраняется…";
    try {
      const result = await api("/api/admin/calculator", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: draft }),
      });
      config = result.config;
      status.textContent = "Калькулятор сохранён.";
    } catch (error) {
      status.textContent = error.message;
    }
  });
}

function renderTypeEditor() {
  viewContent.innerHTML = `
    <button type="button" data-back-types>Назад к типам</button>
    <form class="editor editor-spaced" id="type-editor">
      <label>Название<input name="name" required></label>
      <label>Slug<input name="slug" required></label>
      <label>Описание<textarea name="description"></textarea></label>
      <label>Формат цены
        <select name="price_mode">
          <option value="request">По запросу</option>
          <option value="fixed">Фиксированная</option>
          <option value="range">Диапазон</option>
          <option value="from">От</option>
        </select>
      </label>
      <label>Цена или диапазон<input name="price_value"></label>
      <label>Пояснение к цене<textarea name="price_explanation"></textarea></label>
      <label>SEO title<input name="seo_title"></label>
      <label>SEO description<textarea name="seo_description"></textarea></label>
      <label>Статус
        <select name="status">
          <option value="draft">Черновик</option>
          <option value="published">Опубликовано</option>
          <option value="archived">Архив</option>
        </select>
      </label>
      <label>Порядок<input name="sort_order" type="number" value="0"></label>
      <button type="submit" class="primary">Сохранить</button>
      <p class="status" id="type-status" role="status"></p>
    </form>
  `;
  document.querySelector("[data-back-types]").addEventListener("click", renderTypes);
  document.querySelector("#type-editor").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form).entries());
    body.sort_order = Number(body.sort_order);
    body.service_id = null;
    try {
      await api("/api/admin/types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await renderTypes();
    } catch (error) {
      document.querySelector("#type-status").textContent = error.message;
    }
  });
}

function formatAreaMapSummary(item) {
  const latitude = Number(item.latitude);
  const longitude = Number(item.longitude);
  const radiusKm = Number(item.radius_km);
  if (
    item.latitude == null ||
    item.longitude == null ||
    item.radius_km == null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(radiusKm)
  ) {
    return "Не настроено";
  }
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)} · радиус ${radiusKm.toLocaleString("ru-RU")} км`;
}

async function renderAreas() {
  const data = await api("/api/admin/areas");
  viewContent.innerHTML = `
    <div class="toolbar">
      <p>Для каждой зоны можно задать центр и радиус круга на публичной карте. После сохранения изменения появятся на сайте; проверьте ориентировочные значения перед публикацией.</p>
      <button type="button" class="primary" id="new-area">Новая зона</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Название</th><th>Тип</th><th>Регион</th><th>Центр и радиус</th><th>Статус</th><th>Порядок</th><th></th></tr></thead>
        <tbody>${data.items.map((item) => `
          <tr>
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml({ city: "Город", district: "Район", region: "Регион" }[item.type] || "Город")}</td>
            <td>${escapeHtml(item.region)}</td>
            <td>${escapeHtml(formatAreaMapSummary(item))}</td>
            <td>${item.status === "active" ? "Активна" : "Неактивна"}</td>
            <td>${item.sort_order}</td>
            <td>
              <button type="button" data-edit-area="${item.id}">Редактировать</button>
              <button type="button" data-delete-area="${item.id}" class="danger">Удалить</button>
            </td>
          </tr>
        `).join("")}</tbody>
      </table>
    </div>
  `;
  document.querySelector("#new-area").addEventListener("click", async () => {
    renderAreaEditor();
  });
  document.querySelectorAll("[data-edit-area]").forEach((button) => {
    const item = data.items.find((area) => area.id === Number(button.dataset.editArea));
    button.addEventListener("click", () => renderAreaEditor(item));
  });
  document.querySelectorAll("[data-delete-area]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Удалить эту зону выезда?")) return;
      await api(`/api/admin/areas/${button.dataset.deleteArea}`, { method: "DELETE" });
      await renderAreas();
    });
  });
}

function renderAreaEditor(item = null) {
  viewContent.innerHTML = `
    <button type="button" data-back-areas>Назад к зонам</button>
    <form class="editor editor-spaced" id="area-editor">
      <label>Название<input name="name" required value="${escapeHtml(item?.name || "")}"></label>
      <label>Тип
        <select name="type">
          <option value="city">Город</option>
          <option value="district">Район</option>
          <option value="region">Регион</option>
        </select>
      </label>
      <label>Регион или область<input name="region" value="${escapeHtml(item?.region || "")}"></label>
      <label>Пояснение и исключения<textarea name="explanation">${escapeHtml(item?.explanation || "")}</textarea></label>
      <fieldset class="area-map-fields">
        <legend>Круг на карте</legend>
        <p>Координаты задают центр, радиус — размер зоны. Укажите все три значения или оставьте поля пустыми. Радиус можно менять отдельно для каждого населённого пункта; после сохранения он обновится на публичной карте.</p>
        <div class="area-map-inputs">
          <label>Широта<input name="latitude" type="number" min="-90" max="90" step="0.000001" value="${item?.latitude ?? ""}"></label>
          <label>Долгота<input name="longitude" type="number" min="-180" max="180" step="0.000001" value="${item?.longitude ?? ""}"></label>
          <label>Радиус, км<input name="radius_km" type="number" min="0.1" max="500" step="0.1" value="${item?.radius_km ?? ""}"></label>
        </div>
      </fieldset>
      <label>Активность
        <select name="status">
          <option value="active">Активна</option>
          <option value="inactive">Неактивна</option>
        </select>
      </label>
      <label>Порядок<input name="sort_order" type="number" value="${item?.sort_order ?? 0}"></label>
      <div class="editor-actions">
        <button type="submit" class="primary">Сохранить</button>
        ${item ? '<button type="button" class="danger" id="cancel-area">Отменить</button>' : ""}
      </div>
      <p class="status" id="area-status" role="status"></p>
    </form>
  `;
  const form = document.querySelector("#area-editor");
  form.elements.type.value = item?.type || "city";
  form.elements.status.value = item?.status || "active";
  document.querySelector("[data-back-areas]").addEventListener("click", renderAreas);
  document.querySelector("#cancel-area")?.addEventListener("click", renderAreas);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    body.sort_order = Number(body.sort_order);
    try {
      if (item) {
        await api(`/api/admin/areas/${item.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        await api("/api/admin/areas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
      await renderAreas();
    } catch (error) {
      document.querySelector("#area-status").textContent = error.message;
    }
  });
}

async function renderSettings() {
  const data = await api("/api/admin/settings");
  const settings = data.items;
  viewContent.innerHTML = `
    <form class="editor" id="settings-form">
      ${settingField("companyName", "Название компании", settings.companyName)}
      ${settingField("phone", "Телефон", settings.phone)}
      ${settingField("phoneLink", "Ссылка на телефон", settings.phoneLink)}
      ${settingField("email", "Email", settings.email)}
      ${settingField("telegram", "Telegram", settings.telegram)}
      ${settingField("whatsapp", "WhatsApp", settings.whatsapp)}
      ${settingField("workingHours", "График работы", settings.workingHours)}
      ${settingField("address", "Адрес", settings.address)}
      ${settingField("region", "Регион", settings.region)}
      ${settingField("formEndpoint", "Endpoint заявок", settings.formEndpoint)}
      ${settingField("privacyUrl", "Ссылка на политику обработки данных", settings.privacyUrl ?? "/privacy-policy.html")}
      <p>Ссылка на политику обязательна: пока она не задана, кнопка отправки заявки на сайте останется недоступной.</p>
      ${settingField("siteUrl", "Подтверждённый основной домен с https://", settings.siteUrl)}
      <button type="submit" class="primary">Сохранить настройки</button>
      <p class="status" id="settings-status" role="status"></p>
    </form>
  `;
  document.querySelector("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await api("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      document.querySelector("#settings-status").textContent = "Настройки сохранены.";
    } catch (error) {
      document.querySelector("#settings-status").textContent = error.message;
    }
  });
}

function settingField(name, label, value = "") {
  return `<label>${escapeHtml(label)}<input name="${name}" value="${escapeHtml(value || "")}"></label>`;
}

async function renderMedia() {
  const data = await api("/api/admin/media");
  viewContent.innerHTML = `
    <form class="editor" id="media-form">
      <label>Изображение
        <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required>
      </label>
      <button type="submit" class="primary">Загрузить</button>
      <p class="status" id="media-status" role="status"></p>
    </form>
    <div class="cards editor-spaced">
      ${data.items.map((item) => `
        <article class="card">
          <img class="media-thumbnail" src="/api/media/${item.id}" alt="">
          <p>${escapeHtml(item.original_name)}</p>
          <a href="/api/media/${item.id}" target="_blank" rel="noopener">Открыть</a>
        </article>
      `).join("")}
    </div>
  `;
  document.querySelector("#media-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const statusElement = document.querySelector("#media-status");
    statusElement.textContent = "Загрузка...";
    try {
      const response = await fetch("/api/admin/media", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": csrfToken },
        body: new FormData(event.currentTarget),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось загрузить файл");
      await renderMedia();
    } catch (error) {
      statusElement.textContent = error.message;
    }
  });
}

async function boot() {
  try {
    const data = await api("/api/auth/me");
    if (data.login) {
      csrfToken = data.csrfToken;
      showAdmin(data.login);
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

boot();
