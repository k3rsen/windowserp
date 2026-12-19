const header = document.querySelector("[data-header]");
const menuButton = document.querySelector("[data-menu-button]");
const navigation = document.querySelector("[data-navigation]");
const form = document.querySelector("[data-lead-form]");
const statusElement = document.querySelector("[data-form-status]");
const submitButton = document.querySelector("[data-submit-button]");
const locationField = document.querySelector("[data-location-field]");
const locationInput = document.querySelector("#location");
const serviceSelect = document.querySelector("#service");
const areaSearch = document.querySelector("[data-area-search]");
const areaSearchHint = document.querySelector("[data-area-search-hint]");
const areaList = document.querySelector("[data-area-list]");
const areaStatus = document.querySelector("[data-area-status]");
const areaMapElement = document.querySelector("[data-area-map]");
const areaMapMessage = document.querySelector("[data-area-map-message]");
const areaSelection = document.querySelector("[data-area-selection]");
const privacyLink = document.querySelector("[data-privacy-link]");
const privacyUnavailable = document.querySelector("[data-privacy-unavailable]");
const contactBlock = document.querySelector("[data-contact-block]");
const footerPrivacyLink = document.querySelector("[data-footer-privacy-link]");
const calculatorApp = document.querySelector("[data-calculator-app]");
const calculatorNotice = document.querySelector("[data-calculator-notice]");
let config = {};
let configLoadFailed = false;
let calculatorCart = [];

menuButton?.addEventListener("click", () => {
  const expanded = menuButton.getAttribute("aria-expanded") === "true";
  menuButton.setAttribute("aria-expanded", String(!expanded));
  header.querySelector(".header-inner").classList.toggle("menu-open", !expanded);
});

navigation?.addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    menuButton.setAttribute("aria-expanded", "false");
    header.querySelector(".header-inner").classList.remove("menu-open");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menuButton?.getAttribute("aria-expanded") === "true") {
    menuButton.setAttribute("aria-expanded", "false");
    header.querySelector(".header-inner").classList.remove("menu-open");
    menuButton.focus();
  }
});

function bindImageSlots(root = document) {
  const slots = root.matches?.("[data-image-slot]")
    ? [root]
    : root.querySelectorAll("[data-image-slot]");

  slots.forEach((slot) => {
    const image = slot.querySelector("img");
    if (!image) return;

    const updateState = () => {
      slot.dataset.imageState = image.naturalWidth > 0 ? "loaded" : "fallback";
    };

    image.addEventListener("load", updateState, { once: true });
    image.addEventListener("error", updateState, { once: true });
    if (image.complete) updateState();
  });
}

function initializeReveal() {
  const sections = document.querySelectorAll("[data-reveal]");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion || !("IntersectionObserver" in window)) {
    sections.forEach((section) => section.classList.add("is-visible"));
    return;
  }

  document.documentElement.classList.add("reveal-ready");
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });

  sections.forEach((section) => observer.observe(section));
}

bindImageSlots();
initializeReveal();

document.querySelectorAll("[data-measure-link]").forEach((link) => {
  link.addEventListener("click", () => selectScenario("measure"));
});

document.querySelectorAll("[data-service]").forEach((link) => {
  link.addEventListener("click", () => {
    if (serviceSelect) {
      serviceSelect.value = link.dataset.service;
    }
  });
});

function selectScenario(value) {
  const input = form?.querySelector(`input[name="scenario"][value="${value}"]`);
  if (input) {
    input.checked = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

form?.querySelectorAll('input[name="scenario"]').forEach((input) => {
  input.addEventListener("change", () => {
    const needsMeasure = input.checked && input.value === "measure";
    locationField.hidden = !needsMeasure;
    locationInput.required = needsMeasure;
  });
});

function setFieldError(field, message) {
  const error = document.querySelector(`[data-error-for="${field.name}"]`);
  if (error) {
    error.textContent = message;
  }
  if (message) {
    field.setAttribute("aria-invalid", "true");
    if (error?.id) {
      field.setAttribute("aria-describedby", error.id);
    }
  } else {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
  }
}

function validateForm() {
  let valid = true;

  form.querySelectorAll("[required]").forEach((field) => {
    const message = field.value.trim() ? "" : "Заполните это поле.";
    setFieldError(field, message);
    valid = valid && !message;
  });

  const phone = form.elements.phone;
  if (phone.value.trim() && phone.value.replace(/\D/g, "").length < 6) {
    setFieldError(phone, "Укажите телефон в доступном для связи формате.");
    valid = false;
  }

  const consent = form.elements.consent;
  if (consent && !consent.checked) {
    setFieldError(consent, "Подтвердите согласие на обработку данных.");
    valid = false;
  } else if (consent) {
    setFieldError(consent, "");
  }

  const files = form.elements.attachment?.files || [];
  if (files.length > 3) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Можно прикрепить не более трёх файлов.";
    valid = false;
  }
  for (const file of files) {
    if (file.size > 5 * 1024 * 1024) {
      statusElement.dataset.state = "error";
      statusElement.textContent = "Размер каждого файла не должен превышать 5 МБ.";
      valid = false;
      break;
    }
  }

  return valid;
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();

  statusElement.dataset.state = "";
  statusElement.textContent = "";

  if (typeof config.privacyUrl !== "string" || !config.privacyUrl.trim()) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Отправка заявок временно недоступна. Свяжитесь с нами по телефону в разделе «Контакты».";
    return;
  }

  if (!validateForm()) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Проверьте выделенные поля.";
    form.querySelector("[aria-invalid='true']")?.focus();
    return;
  }

  if (!config.formEndpoint) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Отправка заявок временно недоступна: канал заявки ещё не подключён.";
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = "Отправляем…";
  statusElement.dataset.state = "loading";
  statusElement.textContent = "Отправляем заявку…";

  try {
    const response = await fetch(config.formEndpoint, {
      method: "POST",
      body: new FormData(form),
    });

    const result = await response.json();
    if (!response.ok) {
      const message = typeof result?.error === "string"
        ? result.error
        : "Сервер не принял заявку. Попробуйте позже.";
      throw new Error(message);
    }

    statusElement.dataset.state = "success";
    statusElement.textContent = "Заявка отправлена. Менеджер перезвонит вам в ближайшее время.";
    form.reset();
    locationField.hidden = true;
    locationInput.required = false;
    const sizeScenario = form.querySelector('input[name="scenario"][value="sizes"]');
    if (sizeScenario) {
      sizeScenario.checked = true;
    }
  } catch (error) {
    console.error("Не удалось отправить заявку", error);
    statusElement.dataset.state = "error";
    if (error instanceof TypeError) {
      statusElement.textContent = "Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.";
    } else if (error instanceof SyntaxError) {
      statusElement.textContent = "Сервер вернул некорректный ответ. Попробуйте отправить заявку позже.";
    } else if (error instanceof Error) {
      statusElement.textContent = error.message;
    } else {
      statusElement.textContent = "Не удалось отправить заявку. Попробуйте ещё раз позже.";
    }
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Отправить заявку";
  }
});

async function loadConfig() {
  try {
    const [publicResponse, staticResponse] = await Promise.all([
      fetch("./api/public/config", { cache: "no-store" }),
      fetch("./site-config.json", { cache: "no-store" }),
    ]);
    if (!publicResponse.ok || !staticResponse.ok) {
      throw new Error("Не удалось загрузить конфигурацию сайта");
    }
    const staticConfig = await staticResponse.json();
    const publicConfig = await publicResponse.json();
    config = { ...staticConfig, ...publicConfig };
  } catch (error) {
    console.error("Не удалось загрузить настройки сайта", error);
    configLoadFailed = true;
    config = {};
  }

  renderAreas();
  renderContacts();
  renderWorks();
  renderCalculator();
  if (configLoadFailed) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Не удалось загрузить настройки формы. Обновите страницу и попробуйте снова.";
  } else if (!config.formEndpoint) {
    statusElement.dataset.state = "error";
    statusElement.textContent = "Отправка заявок временно недоступна: канал заявки ещё не подключён.";
  }
  if (areaStatus && !config.serviceAreas) {
    areaStatus.textContent = "Не удалось загрузить актуальный список зон выезда.";
  }
  if (contactBlock && !config.phone && !config.telegram && !config.whatsapp && !config.email) {
    const contactMessage = contactBlock.querySelector("p");
    if (contactMessage && configLoadFailed) {
      contactMessage.textContent = "Не удалось загрузить контакты и канал заявок. Обновите страницу позже.";
    }
  }
  const hasPrivacyPolicy = typeof config.privacyUrl === "string" && Boolean(config.privacyUrl.trim());
  if (privacyLink && hasPrivacyPolicy) {
    privacyLink.href = config.privacyUrl;
    privacyLink.hidden = false;
  }
  if (privacyUnavailable) {
    privacyUnavailable.hidden = Boolean(hasPrivacyPolicy);
  }
  if (submitButton) {
    submitButton.disabled = configLoadFailed || !hasPrivacyPolicy || !config.formEndpoint;
  }
}

function renderAreas() {
  if (!areaList) {
    return;
  }

  const areas = Array.isArray(config.serviceAreas) ? config.serviceAreas : [];
  const normalize = (area) => typeof area === "string"
    ? { name: area, type: "city", region: "", explanation: "" }
    : area;
  const normalizedAreas = areas.map(normalize).filter((area) => area.name);
  if (areaSearchHint) {
    areaSearchHint.hidden = normalizedAreas.length === 0;
  }
  const mapAreas = normalizedAreas.map((area) => ({
    ...area,
    latitude: area.latitude == null ? NaN : Number(area.latitude),
    longitude: area.longitude == null ? NaN : Number(area.longitude),
    radiusKm: area.radius_km == null ? NaN : Number(area.radius_km),
  }));
  const mappableAreas = mapAreas.filter((area) =>
    Number.isFinite(area.latitude) &&
    area.latitude >= -90 &&
    area.latitude <= 90 &&
    Number.isFinite(area.longitude) &&
    area.longitude >= -180 &&
    area.longitude <= 180 &&
    Number.isFinite(area.radiusKm) &&
    area.radiusKm > 0
  );
  const areaKey = (area) => String(area.id ?? area.name);
  const formatRadius = (radius) =>
    Number(radius).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  let selectedArea = null;
  const mapMarkers = new Map();
  let mapSvg = null;
  let radiusCircle = null;
  let mapDescription = null;

  function selectArea(area) {
    selectedArea = area;
    const key = areaKey(area);
    const hasMapData = mappableAreas.some((candidate) => areaKey(candidate) === key);
    if (areaSelection) {
      areaSelection.textContent = hasMapData
        ? `${area.name} — радиус ${formatRadius(area.radiusKm)} км.`
        : `${area.name} — для этой зоны карта пока не настроена.`;
    }

    areaList.querySelectorAll("[data-area-key]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.areaKey === key));
    });

    mapMarkers.forEach((marker, markerKey) => {
      const isSelected = markerKey === key;
      marker.classList.toggle("is-selected", isSelected);
      marker.setAttribute("aria-pressed", String(isSelected));
    });

    if (!mapSvg || !radiusCircle) return;
    if (!hasMapData) {
      radiusCircle.setAttribute("visibility", "hidden");
      if (mapDescription) mapDescription.textContent = `${area.name}: координаты зоны не заданы.`;
      return;
    }

    const point = mapSvg.projectedAreas.get(key);
    if (!point) return;
    radiusCircle.setAttribute("cx", String(point.x));
    radiusCircle.setAttribute("cy", String(point.y));
    radiusCircle.setAttribute("r", String(area.radiusKm * mapSvg.scale));
    radiusCircle.setAttribute("visibility", "visible");
    if (mapDescription) {
      mapDescription.textContent = `${area.name}, радиус выезда ${formatRadius(area.radiusKm)} км.`;
    }
  }

  if (areaMapElement) {
    if (mappableAreas.length === 0) {
      if (areaMapMessage) {
        areaMapMessage.textContent = "Для показа зон задайте координаты и радиус в административной панели.";
      }
      areaMapElement.hidden = true;
    } else {
      areaMapElement.hidden = false;
      const svgNamespace = "http://www.w3.org/2000/svg";
      const createSvgElement = (tagName, attributes = {}, text = "") => {
        const element = document.createElementNS(svgNamespace, tagName);
        Object.entries(attributes).forEach(([name, value]) => {
          element.setAttribute(name, String(value));
        });
        if (text) element.textContent = text;
        return element;
      };
      const width = 960;
      const height = 520;
      const centerLatitude = mappableAreas.reduce((sum, area) => sum + area.latitude, 0) /
        mappableAreas.length;
      const centerLongitude = mappableAreas.reduce((sum, area) => sum + area.longitude, 0) /
        mappableAreas.length;
      const longitudeScale = 111.32 * Math.cos(centerLatitude * Math.PI / 180);
      const projectedAreas = new Map(mappableAreas.map((area) => {
        const x = (area.longitude - centerLongitude) * longitudeScale;
        const y = (centerLatitude - area.latitude) * 111.32;
        return [areaKey(area), { area, x, y }];
      }));
      const areaBounds = [...projectedAreas.values()];
      const paddingKm = Math.max(15, Math.max(
        ...areaBounds.map(({ area }) => area.radiusKm)
      ) * 0.8);
      const minX = Math.min(...areaBounds.map(({ x, area }) => x - area.radiusKm)) - paddingKm;
      const maxX = Math.max(...areaBounds.map(({ x, area }) => x + area.radiusKm)) + paddingKm;
      const minY = Math.min(...areaBounds.map(({ y, area }) => y - area.radiusKm)) - paddingKm;
      const maxY = Math.max(...areaBounds.map(({ y, area }) => y + area.radiusKm)) + paddingKm;
      const scale = Math.min((width - 72) / (maxX - minX), (height - 72) / (maxY - minY));
      const offsetX = (width - (maxX - minX) * scale) / 2;
      const offsetY = (height - (maxY - minY) * scale) / 2;
      const points = new Map([...projectedAreas].map(([key, point]) => [
        key,
        {
          ...point,
          x: offsetX + (point.x - minX) * scale,
          y: offsetY + (point.y - minY) * scale,
        },
      ]));
      const svg = createSvgElement("svg", {
        viewBox: `0 0 ${width} ${height}`,
        preserveAspectRatio: "xMidYMid meet",
        role: "group",
        "aria-labelledby": "area-map-svg-title area-map-svg-description",
      });
      const title = createSvgElement("title", { id: "area-map-svg-title" }, "Зоны выезда");
      mapDescription = createSvgElement("desc", { id: "area-map-svg-description" });
      svg.append(
        title,
        mapDescription,
        createSvgElement("rect", { class: "area-map-background", x: 0, y: 0, width, height })
      );

      const grid = createSvgElement("g", { class: "area-map-grid", "aria-hidden": "true" });
      for (let x = 40; x < width; x += 64) {
        grid.append(createSvgElement("path", { d: `M ${x} 0 V ${height}` }));
      }
      for (let y = 40; y < height; y += 64) {
        grid.append(createSvgElement("path", { d: `M 0 ${y} H ${width}` }));
      }
      svg.append(grid);
      svg.append(
        createSvgElement("text", { class: "area-map-caption", x: 28, y: 36 }, "СХЕМА ЗОН ВЫЕЗДА"),
        createSvgElement("text", { class: "area-map-north", x: width - 34, y: 36, "text-anchor": "middle" }, "С"),
        createSvgElement("path", {
          class: "area-map-north-arrow",
          d: `M ${width - 34} 48 l -5 10 h 10 z`,
          "aria-hidden": "true",
        })
      );

      radiusCircle = createSvgElement("circle", {
        class: "area-map-radius",
        cx: 0,
        cy: 0,
        r: 0,
        visibility: "hidden",
        "aria-hidden": "true",
      });
      svg.append(radiusCircle);

      mappableAreas.forEach((area) => {
        const key = areaKey(area);
        const point = points.get(key);
        const marker = createSvgElement("g", {
          class: "area-map-marker",
          role: "button",
          tabindex: 0,
          "aria-label": `${area.name}, радиус выезда ${formatRadius(area.radiusKm)} км`,
          "aria-pressed": "false",
        });
        marker.append(
          createSvgElement("title", {}, `${area.name} — радиус ${formatRadius(area.radiusKm)} км`),
          createSvgElement("circle", { class: "area-map-marker-hit", cx: point.x, cy: point.y, r: 22 }),
          createSvgElement("circle", { class: "area-map-marker-dot", cx: point.x, cy: point.y, r: 7 })
        );
        marker.addEventListener("click", () => selectArea(area));
        marker.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectArea(area);
          }
        });
        mapMarkers.set(key, marker);
        svg.append(marker);
      });
      areaMapElement.replaceChildren(svg);
      mapSvg = { projectedAreas: points, scale };
      if (areaMapMessage) {
        areaMapMessage.textContent = "Выберите город в списке или нажмите на точку. Перетаскивание и масштабирование отключены.";
      }
    }
  }

  function draw(query = "") {
    const needle = query.trim().toLocaleLowerCase("ru");
    const matches = needle
      ? normalizedAreas.filter((area) =>
          `${area.name} ${area.region || ""} ${area.explanation || ""}`
            .toLocaleLowerCase("ru")
            .includes(needle))
      : normalizedAreas;

    areaList.replaceChildren();
    if (normalizedAreas.length === 0) {
      const item = document.createElement("li");
      item.textContent = "Список зон выезда пока не заполнен.";
      areaList.append(item);
      if (areaStatus) areaStatus.textContent = "";
      return;
    }
    if (matches.length === 0) {
      const item = document.createElement("li");
      item.textContent = "Совпадений не найдено. Оставьте населённый пункт в заявке для уточнения.";
      areaList.append(item);
      if (areaStatus) areaStatus.textContent = "Ничего не найдено.";
      return;
    }

    matches.forEach((area) => {
      const item = document.createElement("li");
      const title = document.createElement("strong");
      const button = document.createElement("button");
      const mapArea = mapAreas.find((candidate) => areaKey(candidate) === areaKey(area));
      const hasMapData = mapArea && mappableAreas.some(
        (candidate) => areaKey(candidate) === areaKey(mapArea)
      );
      title.textContent = area.name;
      title.className = "area-city-name";
      const detailParts = [area.region];
      if (hasMapData) {
        detailParts.push(`радиус ${formatRadius(mapArea.radiusKm)} км`);
      } else {
        detailParts.push("карта не настроена");
      }
      if (area.explanation) detailParts.push(area.explanation);
      const details = document.createElement("span");
      details.className = "area-city-details";
      details.textContent = detailParts.filter(Boolean).join(" · ");
      button.type = "button";
      button.className = "area-city-button";
      button.dataset.areaKey = areaKey(area);
      button.setAttribute("aria-pressed", String(areaKey(selectedArea || {}) === areaKey(area)));
      button.append(title, details);
      button.addEventListener("click", () => selectArea(mapArea || area));
      item.append(button);
      areaList.append(item);
    });
    if (areaStatus) areaStatus.textContent = "";
  }

  const initialArea = mappableAreas.find((area) =>
    area.name.toLocaleLowerCase("ru") === "тула"
  ) || mappableAreas[0] || normalizedAreas[0];
  if (initialArea) selectArea(initialArea);
  if (normalizedAreas.length === 0 && areaMapMessage) {
    areaMapMessage.textContent = "Список зон выезда пока не заполнен.";
  }
  draw();
  areaSearch?.addEventListener("input", () => draw(areaSearch.value));
}

function renderContacts() {
  if (!contactBlock) {
    return;
  }

  const phoneLink = /^tel:\+?[0-9().\s-]+$/i.test(config.phoneLink || "")
    ? config.phoneLink
    : "";
  const phoneLinks = [
    document.querySelector("[data-header-phone]"),
    document.querySelector("[data-nav-phone]"),
  ];
  phoneLinks.forEach((link) => {
    if (link && config.phone && phoneLink) {
      link.href = phoneLink;
      link.textContent = config.phone;
      link.hidden = false;
    }
  });

  const contactDetails = [];
  if (config.phone && phoneLink) {
    const link = document.createElement("a");
    link.href = phoneLink;
    link.textContent = config.phone;
    contactDetails.push(link);
  }
  if (config.email) {
    const link = document.createElement("a");
    link.href = `mailto:${config.email}`;
    link.textContent = config.email;
    contactDetails.push(link);
  }
  if (config.telegram) {
    const link = document.createElement("a");
    link.href = config.telegram;
    link.rel = "noopener";
    link.textContent = "Telegram";
    contactDetails.push(link);
  }
  if (config.whatsapp) {
    const link = document.createElement("a");
    link.href = config.whatsapp;
    link.rel = "noopener";
    link.textContent = "WhatsApp";
    contactDetails.push(link);
  }
  if (config.workingHours) {
    const text = document.createElement("span");
    text.textContent = config.workingHours;
    contactDetails.push(text);
  }
  if (config.address) {
    const text = document.createElement("span");
    text.textContent = config.address;
    contactDetails.push(text);
  }

  if (contactDetails.length > 0) {
    const container = contactBlock.querySelector("[data-footer-details]");
    container.replaceChildren();

    const title = document.createElement("strong");
    title.textContent = config.companyName || "Контакты";
    container.append(title);

    contactDetails.forEach((detail) => {
      container.append(detail);
    });
  }

  const footerBrand = document.querySelector(".footer-brand");
  if (footerBrand && config.companyName) footerBrand.textContent = config.companyName;
  const footerYear = document.querySelector("[data-current-year]");
  if (footerYear) footerYear.textContent = String(new Date().getFullYear());
  if (footerPrivacyLink && config.privacyUrl) {
    footerPrivacyLink.href = config.privacyUrl;
    footerPrivacyLink.hidden = false;
  }
}

function formatPrice(value) {
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value)} ₽`;
}

function calculatorRadio(group, groupName, item, checked, description = "") {
  const label = document.createElement("label");
  label.className = "calculator-choice";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = groupName;
  input.value = item.id;
  input.checked = checked;
  const content = document.createElement("span");
  content.className = "calculator-choice-content";
  const title = document.createElement("strong");
  title.textContent = item.name;
  content.append(title);
  if (description) {
    const detail = document.createElement("small");
    detail.textContent = description;
    content.append(detail);
  }
  label.append(input, content);
  group.append(label);
  return input;
}

function calculatorWindowChoice(group, item, index) {
  const label = document.createElement("label");
  label.className = "calculator-window-choice";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = "calculator-window-type";
  input.value = item.id;
  input.checked = index === 0;

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 72 56");
  icon.setAttribute("aria-hidden", "true");
  const frame = document.createElementNS(icon.namespaceURI, "rect");
  frame.setAttribute("x", "5");
  frame.setAttribute("y", "4");
  frame.setAttribute("width", "62");
  frame.setAttribute("height", "48");
  frame.setAttribute("rx", "2");
  frame.setAttribute("fill", "none");
  frame.setAttribute("stroke", "currentColor");
  frame.setAttribute("stroke-width", "2");
  icon.append(frame);
  const paneCount = Math.max(1, Math.min(4, item.panes));
  const paneWidth = 54 / paneCount;
  for (let pane = 0; pane < paneCount; pane += 1) {
    const paneFrame = document.createElementNS(icon.namespaceURI, "rect");
    paneFrame.setAttribute("x", String(9 + pane * paneWidth));
    paneFrame.setAttribute("y", "8");
    paneFrame.setAttribute("width", String(paneWidth - 4));
    paneFrame.setAttribute("height", "40");
    paneFrame.setAttribute("fill", "none");
    paneFrame.setAttribute("stroke", "currentColor");
    paneFrame.setAttribute("stroke-width", "1.5");
    icon.append(paneFrame);
  }

  const name = document.createElement("span");
  name.textContent = item.name;
  label.append(input, icon, name);
  group.append(label);
}

function calculatorCheckbox(group, item, type) {
  const label = document.createElement("label");
  label.className = "calculator-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.value = item.id;
  input.dataset.calculatorItem = type;
  input.disabled = item.price === null;
  const name = document.createElement("span");
  name.textContent = item.name;
  const price = document.createElement("small");
  price.textContent = item.price === null
    ? "Цена уточняется"
    : item.price === 0 ? "Без доплаты" : `+ ${formatPrice(item.price)}`;
  label.append(input, name, price);
  group.append(label);
}

function renderCalculator() {
  if (!calculatorApp || !calculatorNotice) return;
  if (configLoadFailed) {
    calculatorNotice.textContent = "Не удалось загрузить параметры калькулятора. Обновите страницу или отправьте параметры через форму.";
    calculatorNotice.dataset.state = "error";
    return;
  }
  const calculator = config.calculatorConfig;
  if (config.calculatorConfigError) {
    calculatorNotice.textContent = config.calculatorConfigError;
    calculatorNotice.dataset.state = "error";
    return;
  }
  if (!calculator || !calculator.enabled ||
      !calculator.profiles?.some((profile) => profile.pricePerM2 > 0)) {
    calculatorNotice.replaceChildren();
    const message = document.createElement("p");
    message.textContent = "Онлайн-расчёт пока настраивается. Отправьте размеры через форму — подготовим расчёт по вашим параметрам.";
    const link = document.createElement("a");
    link.className = "text-link";
    link.href = "#estimate";
    link.textContent = "Отправить размеры для расчёта";
    calculatorNotice.append(message, link);
    calculatorNotice.dataset.state = "pending";
    return;
  }

  calculatorNotice.hidden = true;
  calculatorApp.hidden = false;
  calculatorApp.dataset.config = "ready";

  const profilesGroup = calculatorApp.querySelector("[data-calculator-profiles]");
  const profileItems = calculator.profiles.filter((profile) => profile.pricePerM2 > 0);
  const defaultProfileId = profileItems.some((profile) => profile.id === "standard")
    ? "standard"
    : profileItems[0]?.id;
  profilesGroup.replaceChildren();
  profileItems.forEach((profile) => {
    calculatorRadio(
      profilesGroup,
      "calculator-profile",
      profile,
      profile.id === defaultProfileId,
      profile.description || `${formatPrice(profile.pricePerM2)} за м²`
    );
  });

  const typesGroup = calculatorApp.querySelector("[data-calculator-types]");
  typesGroup.replaceChildren();
  calculator.windowTypes.forEach((item, index) => calculatorWindowChoice(typesGroup, item, index));

  const glazingGroup = calculatorApp.querySelector("[data-calculator-glazing]");
  glazingGroup.replaceChildren();
  calculator.glazing.forEach((item, index) =>
    calculatorRadio(glazingGroup, "calculator-glazing", item, index === 0));
  const housesGroup = calculatorApp.querySelector("[data-calculator-houses]");
  housesGroup.replaceChildren();
  calculator.houseTypes.forEach((item, index) =>
    calculatorRadio(housesGroup, "calculator-house", item, index === 0));

  const optionsGroup = calculatorApp.querySelector("[data-calculator-options]");
  optionsGroup.replaceChildren();
  calculator.options.forEach((item) => calculatorCheckbox(optionsGroup, item, "option"));
  const servicesGroup = calculatorApp.querySelector("[data-calculator-services]");
  servicesGroup.replaceChildren();
  calculator.services.forEach((item) => calculatorCheckbox(servicesGroup, item, "service"));

  const widthInput = calculatorApp.querySelector("[data-calculator-width]");
  const heightInput = calculatorApp.querySelector("[data-calculator-height]");
  const widthRange = calculatorApp.querySelector('[data-calculator-range="width"]');
  const heightRange = calculatorApp.querySelector('[data-calculator-range="height"]');
  widthInput.min = calculator.minWidth;
  widthInput.max = calculator.maxWidth;
  heightInput.min = calculator.minHeight;
  heightInput.max = calculator.maxHeight;
  widthRange.min = calculator.minWidth;
  widthRange.max = calculator.maxWidth;
  heightRange.min = calculator.minHeight;
  heightRange.max = calculator.maxHeight;
  widthInput.value = String(Math.max(calculator.minWidth, Math.min(calculator.maxWidth, Number(widthInput.value))));
  heightInput.value = String(Math.max(calculator.minHeight, Math.min(calculator.maxHeight, Number(heightInput.value))));
  widthRange.value = widthInput.value;
  heightRange.value = heightInput.value;
  calculatorApp.querySelector("[data-calculator-dimension-hint]").textContent =
    `Допустимые размеры: ширина ${calculator.minWidth}–${calculator.maxWidth} мм, высота ${calculator.minHeight}–${calculator.maxHeight} мм.`;

  const updateFromControl = (event) => {
    const range = event.target.dataset.calculatorRange;
    const numberInput = event.target.dataset.calculatorInput;
    if (range) {
      calculatorApp.querySelector(`[data-calculator-input="${range}"]`).value = event.target.value;
    } else if (numberInput) {
      calculatorApp.querySelector(`[data-calculator-range="${numberInput}"]`).value = event.target.value;
    }
    updateCalculator();
  };
  calculatorApp.addEventListener("input", updateFromControl);
  calculatorApp.addEventListener("change", updateFromControl);
  calculatorApp.querySelector("[data-calculator-add]").addEventListener("click", addCalculatorItem);
  calculatorApp.querySelector("[data-calculator-clear]").addEventListener("click", () => {
    calculatorCart = [];
    renderCalculatorCart();
    updateCalculator();
  });
  calculatorApp.querySelector("[data-calculator-cart-list]").addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-calculator-item]");
    if (!removeButton) return;
    calculatorCart.splice(Number(removeButton.dataset.removeCalculatorItem), 1);
    renderCalculatorCart();
  });
  calculatorApp.querySelector("[data-calculator-submit]").addEventListener("click", sendCalculatorToLeadForm);
  updateCalculator();
}

function getCalculatorSelection() {
  const readRadio = (name) => calculatorApp.querySelector(`input[name="${name}"]:checked`)?.value;
  const selected = (type) => Array.from(
    calculatorApp.querySelectorAll(`input[data-calculator-item="${type}"]:checked`)
  ).map((input) => input.value);
  return {
    profileId: readRadio("calculator-profile"),
    windowTypeId: readRadio("calculator-window-type"),
    glazingId: readRadio("calculator-glazing"),
    houseId: readRadio("calculator-house"),
    width: Number(calculatorApp.querySelector("[data-calculator-width]").value),
    height: Number(calculatorApp.querySelector("[data-calculator-height]").value),
    quantity: Number(calculatorApp.querySelector("[data-calculator-quantity]").value),
    optionIds: selected("option"),
    serviceIds: selected("service"),
  };
}

function calculateCurrentSelection() {
  const calculator = config.calculatorConfig;
  const selection = getCalculatorSelection();
  const profile = calculator.profiles.find((item) => item.id === selection.profileId);
  const windowType = calculator.windowTypes.find((item) => item.id === selection.windowTypeId);
  const glazing = calculator.glazing.find((item) => item.id === selection.glazingId);
  const house = calculator.houseTypes.find((item) => item.id === selection.houseId);
  const width = calculatorApp.querySelector("[data-calculator-width]");
  const height = calculatorApp.querySelector("[data-calculator-height]");
  const quantity = calculatorApp.querySelector("[data-calculator-quantity]");
  const feedback = calculatorApp.querySelector("[data-calculator-cart-status]");
  const addButton = calculatorApp.querySelector("[data-calculator-add]");

  const dimensionsValid = Number.isInteger(selection.width) &&
    selection.width >= calculator.minWidth && selection.width <= calculator.maxWidth &&
    Number.isInteger(selection.height) &&
    selection.height >= calculator.minHeight && selection.height <= calculator.maxHeight;
  const quantityValid = Number.isInteger(selection.quantity) &&
    selection.quantity >= 1 && selection.quantity <= 20;
  width.setAttribute("aria-invalid", String(!dimensionsValid));
  height.setAttribute("aria-invalid", String(!dimensionsValid));
  quantity.setAttribute("aria-invalid", String(!quantityValid));
  if (!dimensionsValid || !quantityValid || !profile || !windowType || !glazing || !house) {
    feedback.textContent = !dimensionsValid
      ? "Укажите ширину и высоту в допустимом диапазоне."
      : !quantityValid ? "Количество должно быть от 1 до 20."
        : "Выберите параметры окна.";
    addButton.disabled = true;
    calculatorApp.querySelector("[data-calculator-total]").textContent = "—";
    calculatorApp.querySelector("[data-calculator-breakdown]").textContent = "";
    return null;
  }

  const options = calculator.options.filter((item) => selection.optionIds.includes(item.id));
  const services = calculator.services.filter((item) => selection.serviceIds.includes(item.id));
  const area = (selection.width * selection.height) / 1000000;
  const pricePerM2 = profile.pricePerM2 * profile.multiplier *
    windowType.multiplier * glazing.multiplier * house.multiplier;
  const basePrice = Math.round(area * pricePerM2);
  const optionsPrice = options.reduce((total, item) => total + item.price, 0);
  const servicesPrice = services.reduce((total, item) => total + item.price, 0);
  const unitPrice = basePrice + optionsPrice;
  const currentTotal = unitPrice * selection.quantity + servicesPrice;

  feedback.textContent = "";
  addButton.disabled = false;
  calculatorApp.querySelector("[data-calculator-total]").textContent = formatPrice(currentTotal);
  calculatorApp.querySelector("[data-calculator-breakdown]").textContent =
    `${area.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} м² × ${formatPrice(pricePerM2)} за м² + опции ${formatPrice(optionsPrice)} × ${selection.quantity} окон${servicesPrice ? ` + услуги ${formatPrice(servicesPrice)}` : ""}.`;
  return {
    selection,
    profile,
    windowType,
    glazing,
    house,
    options,
    services,
    area,
    basePrice,
    optionsPrice,
    unitPrice,
    servicesPrice,
    total: currentTotal,
  };
}

function updateCalculator() {
  calculateCurrentSelection();
}

function addCalculatorItem() {
  const item = calculateCurrentSelection();
  if (!item) return;
  calculatorCart.push({
    profile: item.profile.name,
    windowType: item.windowType.name,
    glazing: item.glazing.name,
    house: item.house.name,
    width: item.selection.width,
    height: item.selection.height,
    quantity: item.selection.quantity,
    area: item.area,
    baseTotal: item.unitPrice * item.selection.quantity,
    options: item.options.map((option) => option.name),
    services: item.services.map((service) => ({ id: service.id, name: service.name, price: service.price })),
  });
  calculatorApp.querySelector("[data-calculator-cart-status]").textContent = "Окно добавлено в расчёт.";
  renderCalculatorCart();
}

function renderCalculatorCart() {
  const cart = calculatorApp.querySelector("[data-calculator-cart]");
  const list = calculatorApp.querySelector("[data-calculator-cart-list]");
  list.replaceChildren();
  cart.hidden = calculatorCart.length === 0;
  if (calculatorCart.length === 0) return;

  let baseTotal = 0;
  const services = new Map();
  calculatorCart.forEach((item, index) => {
    baseTotal += item.baseTotal;
    item.services.forEach((service) => services.set(service.id, service));
    const row = document.createElement("li");
    const description = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = `${item.windowType} · ${item.width} × ${item.height} мм · ${item.quantity} шт.`;
    const detail = document.createElement("span");
    detail.textContent = `${item.profile}; ${item.glazing}; ${item.house}${item.options.length ? `; опции: ${item.options.join(", ")}` : ""}`;
    description.append(title, detail);
    const total = document.createElement("span");
    total.className = "calculator-cart-item-total";
    total.textContent = formatPrice(item.baseTotal);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "calculator-remove";
    remove.dataset.removeCalculatorItem = String(index);
    remove.setAttribute("aria-label", `Удалить: ${item.windowType}, ${item.width} на ${item.height} мм`);
    remove.textContent = "Удалить";
    row.append(description, total, remove);
    list.append(row);
  });
  const servicesTotal = Array.from(services.values()).reduce((total, item) => total + item.price, 0);
  calculatorApp.querySelector("[data-calculator-cart-total]").textContent =
    formatPrice(baseTotal + servicesTotal);
  if (services.size > 0) {
    const row = document.createElement("li");
    row.className = "calculator-cart-service";
    const title = document.createElement("span");
    title.textContent = `Услуги: ${Array.from(services.values()).map((service) => service.name).join(", ")}`;
    const price = document.createElement("strong");
    price.textContent = formatPrice(servicesTotal);
    row.append(title, price);
    list.append(row);
  }
}

function sendCalculatorToLeadForm() {
  const comment = form?.querySelector("#comment");
  if (!comment || calculatorCart.length === 0) return;
  let baseTotal = 0;
  const services = new Map();
  const lines = calculatorCart.map((item, index) => {
    baseTotal += item.baseTotal;
    item.services.forEach((service) => services.set(service.id, service));
    return `${index + 1}. ${item.windowType}, ${item.width} × ${item.height} мм, ${item.quantity} шт.; профиль: ${item.profile}; стеклопакет: ${item.glazing}; тип дома: ${item.house}${item.options.length ? `; опции: ${item.options.join(", ")}` : ""} — ${formatPrice(item.baseTotal)}`;
  });
  const serviceTotal = Array.from(services.values()).reduce((total, item) => total + item.price, 0);
  if (services.size) {
    lines.push(`Дополнительные услуги: ${Array.from(services.values()).map((item) => item.name).join(", ")} — ${formatPrice(serviceTotal)}`);
  }
  lines.push(`Итого предварительно: ${formatPrice(baseTotal + serviceTotal)}`);
  const summary = `Расчёт из онлайн-калькулятора:\n${lines.join("\n")}\nПредварительная сумма не является окончательной сметой.`;
  if (comment.value.length + summary.length + 2 > 3000) {
    calculatorApp.querySelector("[data-calculator-cart-status]").textContent =
      "Комментарий и расчёт превышают допустимый объём. Сократите комментарий или число позиций.";
    return;
  }
  comment.value = comment.value.trim() ? `${comment.value.trim()}\n\n${summary}` : summary;
  selectScenario("sizes");
  if (serviceSelect) serviceSelect.value = "Окна и двери ПВХ";
  document.querySelector("#estimate")?.scrollIntoView({ behavior: "smooth", block: "start" });
  comment.focus({ preventScroll: true });
}

function renderWorks() {
  if (!Array.isArray(config.works) || config.works.length === 0) {
    return;
  }

  const section = document.createElement("section");
  section.className = "section works-section";
  section.id = "works";
  section.setAttribute("aria-labelledby", "works-title");
  section.setAttribute("data-reveal", "");

  const container = document.createElement("div");
  container.className = "container";
  const heading = document.createElement("div");
  heading.className = "section-heading";
  const title = document.createElement("h2");
  title.id = "works-title";
  title.textContent = "Примеры работ";
  heading.append(title);
  const grid = document.createElement("div");
  grid.className = "works-grid";
  container.append(heading, grid);
  section.append(container);

  config.works.forEach((work) => {
    if (!work.image || !work.title) {
      return;
    }
    const article = document.createElement("article");
    const figure = document.createElement("figure");
    figure.dataset.imageSlot = "";
    const image = document.createElement("img");
    image.src = work.image;
    image.alt = work.alt || work.title;
    image.width = 1200;
    image.height = 900;
    image.loading = "lazy";
    image.decoding = "async";
    figure.append(image);
    const workTitle = document.createElement("h3");
    workTitle.textContent = work.title;
    article.append(figure, workTitle);
    if (work.description) {
      const description = document.createElement("p");
      description.textContent = work.description;
      article.append(description);
    }
    grid.append(article);
  });

  if (grid.children.length > 0) {
    const navLink = document.createElement("a");
    navLink.href = "#works";
    navLink.textContent = "Работы";
    const areaLink = navigation?.querySelector('a[href="#area"]');
    navigation?.insertBefore(navLink, areaLink || null);

    document.querySelector("#services")?.insertAdjacentElement("afterend", section);
    bindImageSlots(section);

    if (document.documentElement.classList.contains("reveal-ready")) {
      requestAnimationFrame(() => section.classList.add("is-visible"));
    } else {
      section.classList.add("is-visible");
    }
  }
}

loadConfig();
