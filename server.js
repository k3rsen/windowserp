const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { DatabaseSync } = require("node:sqlite");

const ROOT = __dirname;
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const PORT = Number(process.env.PORT || 4173);
const DB_PATH = process.env.DB_PATH || path.join(ROOT, "data", "cms.sqlite");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, "data", "uploads");
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_USER_IDS = String(process.env.TELEGRAM_USER_IDS || "")
  .split(",")
  .map((userId) => userId.trim())
  .filter(Boolean);
const TELEGRAM_CHAT_IDS = String(process.env.TELEGRAM_CHAT_IDS || "")
  .split(",")
  .map((chatId) => chatId.trim())
  .filter(Boolean);
const TELEGRAM_RECIPIENT_IDS = [...new Set([...TELEGRAM_USER_IDS, ...TELEGRAM_CHAT_IDS])];
const DATABASE_BACKUP_INTERVAL_HOURS = Number(process.env.DATABASE_BACKUP_INTERVAL_HOURS || 3);
const DATABASE_BACKUP_RETENTION = Number(process.env.DATABASE_BACKUP_RETENTION || 24);
const DATABASE_BACKUP_DIR = process.env.DATABASE_BACKUP_DIR
  ? path.resolve(ROOT, process.env.DATABASE_BACKUP_DIR)
  : path.join(path.dirname(DB_PATH), "backups");
const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 3;
const MAX_BODY = MAX_ATTACHMENTS * MAX_ATTACHMENT_SIZE + 1024 * 1024;
const DEFAULT_CALCULATOR_CONFIG = {
  enabled: true,
  minWidth: 250,
  maxWidth: 5000,
  minHeight: 250,
  maxHeight: 5000,
  profiles: [
    { id: "base", name: "Базовая", description: "Демонстрационный тариф", pricePerM2: 3800, multiplier: 1 },
    { id: "standard", name: "Стандарт", description: "Демонстрационный тариф", pricePerM2: 4300, multiplier: 1 },
    { id: "premium", name: "Премиум", description: "Демонстрационный тариф", pricePerM2: 5100, multiplier: 1 },
  ],
  windowTypes: [
    { id: "one-sash", name: "Одна створка", panes: 1, multiplier: 1 },
    { id: "two-sash", name: "Две створки", panes: 2, multiplier: 1.35 },
    { id: "three-sash", name: "Три створки", panes: 3, multiplier: 1.65 },
  ],
  glazing: [
    { id: "single-chamber", name: "Однокамерный", multiplier: 1 },
    { id: "double-chamber", name: "Двухкамерный", multiplier: 1.2 },
  ],
  houseTypes: [
    { id: "panel", name: "Панельный", multiplier: 1 },
    { id: "brick", name: "Кирпичный", multiplier: 1.05 },
  ],
  options: [
    { id: "sill", name: "Подоконник", price: 700 },
    { id: "drip", name: "Отлив", price: 500 },
    { id: "reveals", name: "Откосы", price: 1200 },
    { id: "lamination", name: "Ламинация", price: 1500 },
    { id: "mosquito-net", name: "Москитная сетка", price: 800 },
  ],
  services: [
    { id: "installation", name: "Монтаж", price: 2500 },
    { id: "delivery", name: "Доставка", price: 1500 },
  ],
};
const allowedAttachmentTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

if (TELEGRAM_BOT_TOKEN && !/^\d+:[A-Za-z0-9_-]+$/.test(TELEGRAM_BOT_TOKEN)) {
  throw new Error("TELEGRAM_BOT_TOKEN has an invalid format.");
}
if (TELEGRAM_RECIPIENT_IDS.length > 20 ||
    TELEGRAM_USER_IDS.some((userId) => !/^[1-9]\d*$/.test(userId)) ||
    TELEGRAM_CHAT_IDS.some((chatId) => !/^-?[1-9]\d*$/.test(chatId))) {
  throw new Error("Telegram recipient IDs must be valid numeric IDs, with no more than 20 recipients.");
}
if (!Number.isInteger(DATABASE_BACKUP_INTERVAL_HOURS) ||
    DATABASE_BACKUP_INTERVAL_HOURS < 1 || DATABASE_BACKUP_INTERVAL_HOURS > 168) {
  throw new Error("DATABASE_BACKUP_INTERVAL_HOURS must be an integer from 1 to 168.");
}
if (!Number.isInteger(DATABASE_BACKUP_RETENTION) ||
    DATABASE_BACKUP_RETENTION < 1 || DATABASE_BACKUP_RETENTION > 365) {
  throw new Error("DATABASE_BACKUP_RETENTION must be an integer from 1 to 365.");
}

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");
const migration = fs.readFileSync(path.join(ROOT, "migrations", "001-admin-cms.sql"), "utf8");
db.exec(migration);

const leadColumns = new Set(
  db.prepare("PRAGMA table_info(leads)").all().map((column) => column.name)
);
if (!leadColumns.has("consent_at")) {
  db.exec("ALTER TABLE leads ADD COLUMN consent_at TEXT NOT NULL DEFAULT ''");
}
if (!leadColumns.has("consent_text")) {
  db.exec("ALTER TABLE leads ADD COLUMN consent_text TEXT NOT NULL DEFAULT ''");
}
if (!leadColumns.has("source_ip_hash")) {
  db.exec("ALTER TABLE leads ADD COLUMN source_ip_hash TEXT NOT NULL DEFAULT ''");
}
db.exec(`
  CREATE TABLE IF NOT EXISTS notification_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('pending','sent','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    sent_at TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
  );
`);

const areaColumns = new Set(
  db.prepare("PRAGMA table_info(service_areas)").all().map((column) => column.name)
);
if (!areaColumns.has("type")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN type TEXT NOT NULL DEFAULT 'city'");
}
if (!areaColumns.has("region")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN region TEXT NOT NULL DEFAULT ''");
}
if (!areaColumns.has("explanation")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN explanation TEXT NOT NULL DEFAULT ''");
}
if (!areaColumns.has("latitude")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN latitude REAL");
}
if (!areaColumns.has("longitude")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN longitude REAL");
}
if (!areaColumns.has("radius_km")) {
  db.exec("ALTER TABLE service_areas ADD COLUMN radius_km REAL");
}

const now = () => new Date().toISOString();
const DEFAULT_SERVICE_AREAS = [
  { name: "Тула", region: "Тульская область", latitude: 54.1930, longitude: 37.6173, radiusKm: 30 },
  { name: "Щёкино", region: "Тульская область", latitude: 54.0024, longitude: 37.5170, radiusKm: 30 },
  { name: "Ясногорск", region: "Тульская область", latitude: 54.4796, longitude: 37.6893, radiusKm: 30 },
  { name: "Заокский", region: "Тульская область", latitude: 54.7280, longitude: 37.4053, radiusKm: 25 },
  { name: "Серпухов", region: "Московская область", latitude: 54.9158, longitude: 37.4114, radiusKm: 25 },
  { name: "Протвино", region: "Московская область", latitude: 54.8706, longitude: 37.2183, radiusKm: 25 },
  { name: "Пущино", region: "Московская область", latitude: 54.8324, longitude: 37.6250, radiusKm: 25 },
  { name: "Оболенск", region: "Московская область", latitude: 54.9772, longitude: 37.2262, radiusKm: 25 },
  { name: "Кремёнки", region: "Калужская область", latitude: 54.8867, longitude: 37.1178, radiusKm: 25 },
  { name: "Таруса", region: "Калужская область", latitude: 54.7292, longitude: 37.1800, radiusKm: 25 },
  { name: "Чехов", region: "Московская область", latitude: 55.1431, longitude: 37.4545, radiusKm: 20 },
];
const findServiceArea = db.prepare(
  "SELECT id,latitude,longitude,radius_km FROM service_areas WHERE name=? COLLATE NOCASE LIMIT 1"
);
const insertServiceArea = db.prepare(
  "INSERT INTO service_areas (name,type,region,explanation,latitude,longitude,radius_km,status,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
);
const updateServiceAreaCoordinates = db.prepare(
  "UPDATE service_areas SET latitude=?,longitude=?,radius_km=?,updated_at=? WHERE id=?"
);
DEFAULT_SERVICE_AREAS.forEach((area, index) => {
  const existing = findServiceArea.get(area.name);
  if (existing) {
    if (existing.latitude == null && existing.longitude == null && existing.radius_km == null) {
      updateServiceAreaCoordinates.run(
        area.latitude,
        area.longitude,
        area.radiusKm,
        now(),
        existing.id
      );
    }
    return;
  }
  const timestamp = now();
  insertServiceArea.run(
    area.name,
    "city",
    area.region,
    "",
    area.latitude,
    area.longitude,
    area.radiusKm,
    "active",
    index * 10,
    timestamp,
    timestamp
  );
});
const loginAttempts = new Map();
const sessions = new Map();
const leadAttempts = new Map();

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [scheme, salt, expected] = String(stored).split(":");
  if (scheme !== "scrypt" || !salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString("hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  const actualBuffer = Buffer.from(actual, "hex");
  return expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

async function bootstrapAdmin() {
  const existing = db.prepare("SELECT id FROM users LIMIT 1").get();
  if (existing) return;

  const login = process.env.BOOTSTRAP_ADMIN_LOGIN;
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!login || !password) {
    console.log("No users. Set BOOTSTRAP_ADMIN_LOGIN and BOOTSTRAP_ADMIN_PASSWORD to create the first administrator.");
    return;
  }
  if (password.length < 12) {
    throw new Error("BOOTSTRAP_ADMIN_PASSWORD must contain at least 12 characters.");
  }

  db.prepare(
    "INSERT INTO users (login,password_hash,role,active,created_at,updated_at) VALUES (?,?,?,?,?,?)"
  ).run(login.trim(), hashPassword(password), "admin", 1, now(), now());
  console.log("First administrator created.");
}

function sendJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function formatDateDmy(value) {
  const date = String(value ?? "");
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : date;
}

function excelColumnName(index) {
  let number = index + 1;
  let name = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

function createWorksheetXml(rows) {
  const columnCount = rows.reduce((count, row) => Math.max(count, row.length), 1);
  const lastColumn = excelColumnName(columnCount - 1);
  const lastRow = Math.max(1, rows.length);
  const widths = Array.from({ length: columnCount }, (_, columnIndex) => {
    const maximum = rows.reduce((width, row) => {
      return Math.max(width, String(row[columnIndex] ?? "").length + 2);
    }, 10);
    return Math.min(48, maximum);
  });
  const columnsXml = widths.map((width, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
  ).join("");
  const rowsXml = rows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cells = row.map((value, columnIndex) => {
      const reference = `${excelColumnName(columnIndex)}${rowNumber}`;
      const style = rowIndex === 0 ? ' s="1"' : "";
      if (typeof value === "number" && Number.isFinite(value)) {
        return `<c r="${reference}"${style}><v>${value}</v></c>`;
      }
      return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowNumber}">${cells}</row>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastColumn}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  <cols>${columnsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  <autoFilter ref="A1:${lastColumn}${lastRow}"/>
</worksheet>`;
}

const crc32Table = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) ? 0xEDB88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function calculateCrc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) {
    crc = crc32Table[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createZipArchive(files) {
  const date = new Date();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((Math.max(1980, date.getFullYear()) - 1980) << 9) |
    ((date.getMonth() + 1) << 5) | date.getDate();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const content = Buffer.from(file.content, "utf8");
    const compressed = zlib.deflateRawSync(content);
    const crc = calculateCrc32(content);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034B50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(content.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014B50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(content.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, name);
    localOffset += localHeader.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054B50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);
  endRecord.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}

function createXlsxWorkbook(sheets) {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}
</Types>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView/></bookViews>
  <sheets>${sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets>
</workbook>`;
  const workbookRelationships = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F5B78"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  const rootRelationships = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  return createZipArchive([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRelationships },
    { name: "xl/workbook.xml", content: workbook },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRelationships },
    { name: "xl/styles.xml", content: styles },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      content: createWorksheetXml(sheet.rows),
    })),
  ]);
}

function splitTelegramMessage(text) {
  const maxLength = 3800;
  const chunks = [];
  let chunk = "";
  let chunkLength = 0;

  for (const character of text) {
    if (chunkLength + character.length > maxLength) {
      chunks.push(chunk);
      chunk = "";
      chunkLength = 0;
    }
    chunk += character;
    chunkLength += character.length;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

async function sendTelegramRequest(method, requestOptions) {
  const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    ...requestOptions,
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (!response.ok || result.ok !== true) {
    throw new Error(`Telegram returned HTTP ${response.status}.`);
  }
}

async function sendTelegramLeadNotice(lead, attachments) {
  if (!TELEGRAM_BOT_TOKEN || TELEGRAM_RECIPIENT_IDS.length === 0) return null;

  const text = [
    `Новая заявка №${lead.id}`,
    `Имя: ${lead.name}`,
    `Телефон: ${lead.phone}`,
    `Способ расчёта: ${lead.scenario === "measure" ? "Нужен замер" : "Есть размеры"}`,
    `Адрес: ${lead.location || "Не указан"}`,
    `Тип конструкции: ${lead.service || "Не выбран"}`,
    `Комментарий:\n${lead.comment || "Не указан"}`,
    `Согласие на обработку данных: ${lead.consent ? "подтверждено" : "нет"}`,
    `Файлы: ${attachments.length ? attachments.map((file) => file.filename).join(", ") : "не прикреплены"}`,
  ].join("\n");
  const messages = splitTelegramMessage(text).map((part, index) =>
    index === 0 ? part : `Продолжение заявки №${lead.id}:\n${part}`
  );

  const results = await Promise.allSettled(TELEGRAM_RECIPIENT_IDS.map(async (chatId) => {
    let deliveryFailed = false;
    for (const message of messages) {
      try {
        await sendTelegramRequest("sendMessage", {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: message,
          }),
        });
      } catch {
        deliveryFailed = true;
      }
    }

    for (const attachment of attachments) {
      const body = new FormData();
      body.set("chat_id", chatId);
      body.set("caption", `Вложение к заявке №${lead.id}: ${attachment.filename}`);
      body.set(
        "document",
        new Blob([attachment.data], { type: attachment.mimeType }),
        attachment.filename
      );
      try {
        await sendTelegramRequest("sendDocument", { body });
      } catch {
        deliveryFailed = true;
      }
    }

    if (deliveryFailed) {
      throw new Error("One or more Telegram messages or attachments failed.");
    }
  }));
  const failed = results.filter((result) => result.status === "rejected");
  if (failed.length > 0) {
    console.error(`Telegram notification failed for ${failed.length} recipient(s).`);
  }
  return failed.length === 0;
}

let backupInProgress = false;
async function createDatabaseBackup() {
  if (backupInProgress) {
    throw new Error("A database backup is already in progress.");
  }
  backupInProgress = true;
  let temporaryPath = "";
  let completed = false;

  try {
    await fsp.mkdir(DATABASE_BACKUP_DIR, { recursive: true, mode: 0o700 });
    const directoryStats = await fsp.lstat(DATABASE_BACKUP_DIR);
    if (!directoryStats.isDirectory() || directoryStats.isSymbolicLink()) {
      throw new Error("DATABASE_BACKUP_DIR must point to a real directory.");
    }
    if (process.platform !== "win32" && (directoryStats.mode & 0o077) !== 0) {
      throw new Error("DATABASE_BACKUP_DIR must not be accessible to group or other users.");
    }

    const timestamp = new Date().toISOString().replace(/[-:.]/g, "");
    const filename = `cms-${timestamp}.sqlite`;
    const destinationPath = path.join(DATABASE_BACKUP_DIR, filename);
    temporaryPath = `${destinationPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    await fsp.writeFile(temporaryPath, db.serialize(), { flag: "wx", mode: 0o600 });

    const backupDb = new DatabaseSync(temporaryPath, { readOnly: true });
    try {
      const check = backupDb.prepare("PRAGMA quick_check").get();
      if (check?.quick_check !== "ok") {
        throw new Error("SQLite backup integrity check failed.");
      }
    } finally {
      backupDb.close();
      await Promise.all(["-wal", "-shm"].map((suffix) =>
        fsp.rm(`${temporaryPath}${suffix}`, { force: true })
      ));
    }
    await fsp.rename(temporaryPath, destinationPath);
    temporaryPath = "";

    const backups = (await fsp.readdir(DATABASE_BACKUP_DIR, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /^cms-\d{8}T\d{9}Z\.sqlite$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    const expiredBackups = backups.slice(0, Math.max(0, backups.length - DATABASE_BACKUP_RETENTION));
    for (const expiredBackup of expiredBackups) {
      await fsp.rm(path.join(DATABASE_BACKUP_DIR, expiredBackup));
    }

    console.log(`Local SQLite backup created: ${filename}`);
    completed = true;
  } finally {
    if (!completed && temporaryPath) {
      await fsp.rm(temporaryPath, { force: true });
    }
    backupInProgress = false;
  }
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self'; script-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'"
  );
}

function getSetting(key) {
  const row = db.prepare("SELECT value FROM settings WHERE key=?").get(key);
  if (row) return row.value;
  return key === "privacyUrl" ? "/privacy-policy.html" : "";
}

function cloneDefaultCalculatorConfig() {
  return JSON.parse(JSON.stringify(DEFAULT_CALCULATOR_CONFIG));
}

function isNonEmptyText(value, maxLength = 100) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function isValidMultiplier(value) {
  return Number.isFinite(value) && value >= 0.1 && value <= 10;
}

function isValidNullablePrice(value) {
  return value === null || (Number.isFinite(value) && value >= 0 && value <= 100000000);
}

function validateCalculatorConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      typeof config.enabled !== "boolean") {
    return "Проверьте настройки включения калькулятора.";
  }
  for (const key of ["minWidth", "maxWidth", "minHeight", "maxHeight"]) {
    if (!Number.isInteger(config[key]) || config[key] < 250 || config[key] > 5000) {
      return "Размеры должны быть целыми числами от 250 до 5000 мм.";
    }
  }
  if (config.minWidth >= config.maxWidth || config.minHeight >= config.maxHeight) {
    return "Максимальный размер должен быть больше минимального.";
  }

  const validateChoices = (key, { price = false, panes = false } = {}) => {
    const items = config[key];
    if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
      return `Добавьте от 1 до 20 значений в раздел «${key}».`;
    }
    const ids = new Set();
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item) ||
          !/^[a-z0-9-]{1,40}$/.test(item.id) || ids.has(item.id) ||
          !isNonEmptyText(item.name, 100)) {
        return `Проверьте названия и идентификаторы в разделе «${key}».`;
      }
      ids.add(item.id);
      if (price && !isValidNullablePrice(item.price)) {
        return `Цена в разделе «${key}» должна быть пустой или числом от 0 до 100 000 000.`;
      }
      if (item.multiplier !== undefined && !isValidMultiplier(item.multiplier)) {
        return `Коэффициент в разделе «${key}» должен быть от 0,1 до 10.`;
      }
      if (panes && (!Number.isInteger(item.panes) || item.panes < 1 || item.panes > 4)) {
        return "Число секций окна должно быть от 1 до 4.";
      }
    }
    return "";
  };

  for (const key of ["profiles", "windowTypes", "glazing", "houseTypes", "options", "services"]) {
    const error = validateChoices(key, {
      price: key === "options" || key === "services",
      panes: key === "windowTypes",
    });
    if (error) return error;
  }
  for (const profile of config.profiles) {
    if (!isValidNullablePrice(profile.pricePerM2) || !isValidMultiplier(profile.multiplier) ||
        typeof profile.description !== "string" || profile.description.length > 180) {
      return "Проверьте цену, коэффициент и описание профильной системы.";
    }
  }
  if (config.enabled && !config.profiles.some((profile) => profile.pricePerM2 > 0)) {
    return "Чтобы включить калькулятор, укажите цену за м² хотя бы для одной профильной системы.";
  }
  return "";
}

function getCalculatorConfig() {
  const raw = getSetting("calculatorConfig");
  if (!raw) return { config: cloneDefaultCalculatorConfig(), error: "" };
  try {
    const config = JSON.parse(raw);
    const error = validateCalculatorConfig(config);
    return error
      ? { config: cloneDefaultCalculatorConfig(), error: "Настройки калькулятора повреждены. Проверьте их в админ-панели." }
      : { config, error: "" };
  } catch {
    return { config: cloneDefaultCalculatorConfig(), error: "Настройки калькулятора повреждены. Проверьте их в админ-панели." };
  }
}

function getSiteUrl() {
  const configured = String(process.env.SITE_URL || getSetting("siteUrl") || "").trim();
  if (!/^https:\/\//i.test(configured)) return "";
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || url.username || url.password ||
        (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return "";
    url.pathname = "/";
    return url.origin;
  } catch {
    return "";
  }
}

function isSafeSettingUrl(key, value) {
  const urlValue = String(value ?? "").trim();
  if (!urlValue) return true;
  if (key === "phoneLink") {
    return /^tel:\+?[0-9().\s-]+$/i.test(urlValue);
  }
  if (key === "formEndpoint") {
    return urlValue.startsWith("/") && !urlValue.startsWith("//");
  }
  if (key === "privacyUrl") {
    if (urlValue.startsWith("/") && !urlValue.startsWith("//")) return true;
  }
  if (["telegram", "whatsapp", "privacyUrl"].includes(key)) {
    try {
      const url = new URL(urlValue);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  return true;
}

function escapeHtmlAttribute(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildHomeSchema(pageUrl, baseUrl) {
  const services = [
    {
      name: "Окна и двери ПВХ",
      description: "Изготовление и монтаж окон и дверей ПВХ по размерам или проекту.",
    },
    {
      name: "Алюминиевые конструкции",
      description: "Входные группы, раздвижные системы, витражи, перегородки и фасады.",
    },
    {
      name: "Сложное и панорамное остекление",
      description: "Нестандартные формы и остекление сложных объектов.",
    },
    {
      name: "Изготовление конструкций по размерам",
      description: "Изготовление конструкций по предоставленным размерам или эскизу.",
    },
  ];

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#webpage`,
        "url": pageUrl,
        "name": "Окна, двери и остекление из ПВХ и алюминия",
        "inLanguage": "ru-RU",
      },
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          {
            "@type": "ListItem",
            "position": 1,
            "name": "Главная",
            "item": pageUrl,
          },
        ],
      },
      ...services.map((service) => ({
        "@type": "Service",
        "name": service.name,
        "description": service.description,
        "url": `${baseUrl}/#services`,
      })),
    ],
  };
}

function parseCookies(header = "") {
  const output = {};
  for (const item of header.split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (!key) continue;
    output[key] = decodeURIComponent(rest.join("="));
  }
  return output;
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getSession(req) {
  const cookie = parseCookies(req.headers.cookie);
  const token = cookie.admin_session;
  if (!token) return null;
  const row = db.prepare(
    `SELECT s.id,s.user_id,s.csrf_token,s.expires_at,u.login,u.role,u.active
     FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=?`
  ).get(tokenHash(token));
  if (!row || row.active !== 1 || new Date(row.expires_at) <= new Date()) {
    if (row) db.prepare("DELETE FROM sessions WHERE id=?").run(row.id);
    return null;
  }
  return row;
}

function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) {
    sendJson(res, 401, { error: "Требуется вход" });
    return null;
  }
  return session;
}

function requireCsrf(req, res, session) {
  const header = req.headers["x-csrf-token"];
  if (!header || header !== session.csrf_token) {
    sendJson(res, 403, { error: "Недействительный CSRF-токен" });
    return false;
  }
  return true;
}

function checkSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  return origin === `http://${host}` || origin === `https://${host}`;
}

async function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(Object.assign(new Error("Тело запроса слишком большое"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function parseJson(req) {
  const body = await readBody(req);
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw Object.assign(new Error("Некорректный JSON"), { status: 400 });
  }
}

function parseMultipart(req, body) {
  const contentType = req.headers["content-type"] || "";
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) {
    throw Object.assign(new Error("Некорректный multipart-запрос"), { status: 400 });
  }
  const boundary = Buffer.from(`--${boundaryMatch[1] || boundaryMatch[2]}`);
  const fields = {};
  const files = [];

  let cursor = body.indexOf(boundary);
  if (cursor !== 0) {
    throw Object.assign(new Error("Некорректный multipart-запрос"), { status: 400 });
  }

  while (cursor !== -1) {
    const next = body.indexOf(boundary, cursor + boundary.length);
    if (next === -1) break;
    let part = body.subarray(cursor + boundary.length, next);
    if (part.subarray(0, 2).toString() === "\r\n") part = part.subarray(2);
    if (part.subarray(part.length - 2).toString() === "\r\n") part = part.subarray(0, -2);

    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd === -1) {
      cursor = next;
      continue;
    }
    const headers = part.subarray(0, headerEnd).toString("utf8");
    let data = part.subarray(headerEnd + 4);
    if (data.subarray(data.length - 2).toString() === "\r\n") data = data.subarray(0, -2);

    const nameMatch = headers.match(/name="([^"]+)"/i);
    if (!nameMatch) {
      cursor = next;
      continue;
    }
    const name = nameMatch[1];
    const filenameMatch = headers.match(/filename="([^"]*)"/i);
    if (filenameMatch && filenameMatch[1]) {
      const mimeMatch = headers.match(/Content-Type:\s*([^\r\n]+)/i);
      files.push({
        name,
        filename: path.basename(filenameMatch[1]),
        mimeType: mimeMatch ? mimeMatch[1].trim().toLowerCase() : "application/octet-stream",
        data,
      });
    } else {
      fields[name] = data.toString("utf8");
    }
    cursor = next;
  }

  return { fields, files };
}

function cleanText(value, max = 2000) {
  return String(value ?? "").trim().slice(0, max);
}

function isValidStatus(status, allowed) {
  return allowed.includes(status);
}

function audit(session, action, entityType, entityId = "", details = "") {
  db.prepare(
    "INSERT INTO audit_logs (user_id,action,entity_type,entity_id,details,created_at) VALUES (?,?,?,?,?,?)"
  ).run(session?.user_id || null, action, entityType, String(entityId), cleanText(details, 5000), now());
}

async function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    sendText(res, 400, "Bad request");
    return;
  }

  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/admin") pathname = "/admin.html";

  const allowed = new Set([
    "/index.html",
    "/privacy-policy.html",
    "/404.html",
    "/robots.txt",
    "/sitemap.xml",
    "/styles.css",
    "/script.js",
    "/site-config.json",
    "/admin.html",
    "/admin.css",
    "/admin.js",
    "/assets/images/hero-window-city.jpg",
    "/assets/images/services/pvc_windows_and_door_1200x860.png",
    "/assets/images/services/aluminum_constructions_900x1120.png",
    "/assets/images/services/panoramic_windows_realistic_1100x760.png",
    "/assets/images/services/terraces_verandas_820x940.png",
    "/assets/images/services/Окна по индивидуальным размерам.png",
    "/assets/fonts/onest-cyrillic.woff2",
    "/assets/fonts/onest-latin.woff2",
    "/assets/fonts/scada-cyrillic-400.woff2",
    "/assets/fonts/scada-cyrillic-700.woff2",
    "/assets/fonts/scada-latin-400.woff2",
    "/assets/fonts/scada-latin-700.woff2",
    "/assets/vendor/leaflet/leaflet.css",
    "/assets/vendor/leaflet/leaflet.js",
    "/assets/vendor/leaflet/images/layers-2x.png",
    "/assets/vendor/leaflet/images/layers.png",
    "/assets/vendor/leaflet/images/marker-icon-2x.png",
    "/assets/vendor/leaflet/images/marker-icon.png",
    "/assets/vendor/leaflet/images/marker-shadow.png",
  ]);
  if (!allowed.has(pathname)) {
    try {
      const data = await fsp.readFile(path.join(ROOT, "404.html"));
      res.writeHead(404, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(data);
    } catch {
      sendText(res, 404, "Not found");
    }
    return;
  }

  const filePath = path.join(ROOT, pathname.slice(1));
  try {
    let data = await fsp.readFile(filePath);
    const ext = path.extname(filePath);
    if (pathname === "/index.html") {
      let html = data.toString("utf8");
      const baseUrl = getSiteUrl();
      if (baseUrl) {
        const pageUrl = `${baseUrl}/`;
        html = html.replace(
          "<!--seo:canonical-->",
          `<link rel="canonical" href="${escapeHtmlAttribute(pageUrl)}">`
        );
        html = html.replace(
          "<!--seo:ogurl-->",
          `<meta property="og:url" content="${escapeHtmlAttribute(pageUrl)}">`
        );
        const schema = buildHomeSchema(pageUrl, baseUrl);
        html = html.replace(
          "<!--seo:jsonld-->",
          `<script type="application/ld+json">${JSON.stringify(schema)}</script>`
        );
      } else {
        html = html
          .replace("<!--seo:canonical-->", "")
          .replace("<!--seo:ogurl-->", "")
          .replace("<!--seo:jsonld-->", "");
      }
      data = Buffer.from(html);
    }
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
      ".woff2": "font/woff2",
    };
    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    });
    res.end(data);
  } catch {
    sendText(res, 404, "Not found");
  }
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  const url = new URL(req.url, "http://localhost");

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method === "GET" && url.pathname === "/robots.txt") {
      const baseUrl = getSiteUrl();
      let body = "User-agent: *\nAllow: /\n\nDisallow: /admin\nDisallow: /api/\n";
      if (baseUrl) body += `\nSitemap: ${baseUrl}/sitemap.xml\n`;
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(body);
      return;
    }
    if (req.method === "GET" && url.pathname === "/sitemap.xml") {
      const baseUrl = getSiteUrl();
      if (!baseUrl) {
        res.writeHead(404, { "Content-Type": "application/xml; charset=utf-8" });
        res.end('<?xml version="1.0" encoding="UTF-8"?><error>Domain not configured</error>');
        return;
      }
      const body =
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `  <url><loc>${escapeXml(`${baseUrl}/`)}</loc></url>\n` +
        '</urlset>\n';
      res.writeHead(200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(body);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Method not allowed");
      return;
    }
    await serveStatic(req, res);
  } catch (error) {
    console.error(error);
    sendJson(res, error.status || 500, {
      error: error.status ? error.message : "Внутренняя ошибка сервера",
    });
  }
});

function getClientSummaries() {
  const leads = db.prepare(
    "SELECT name,phone,created_at FROM leads ORDER BY created_at ASC,id ASC"
  ).all();
  const clientsByPhone = new Map();

  for (const lead of leads) {
    const phone = String(lead.phone || "");
    let phoneKey = phone.replace(/\D/g, "");
    if (phoneKey.length === 11 && phoneKey.startsWith("8")) {
      phoneKey = `7${phoneKey.slice(1)}`;
    }
    phoneKey ||= phone.trim().toLocaleLowerCase("ru");
    const existing = clientsByPhone.get(phoneKey);
    if (existing) {
      existing.name = lead.name || existing.name;
      existing.phone = phone || existing.phone;
      existing.last_request_at = lead.created_at;
      existing.request_count += 1;
    } else {
      clientsByPhone.set(phoneKey, {
        name: lead.name,
        phone,
        first_request_at: lead.created_at,
        last_request_at: lead.created_at,
        request_count: 1,
      });
    }
  }

  return [...clientsByPhone.values()].sort((first, second) =>
    second.last_request_at.localeCompare(first.last_request_at) ||
    first.phone.localeCompare(second.phone)
  );
}

function parseAreaMapFields(body) {
  const parseOptionalNumber = (value) =>
    value === undefined || value === null || value === "" ? null : Number(value);
  const latitude = parseOptionalNumber(body.latitude);
  const longitude = parseOptionalNumber(body.longitude);
  const radiusKm = parseOptionalNumber(body.radius_km);
  const values = { latitude, longitude, radiusKm };

  if ([latitude, longitude, radiusKm].every((value) => value === null)) {
    return { values };
  }
  if (![latitude, longitude, radiusKm].every(Number.isFinite)) {
    return {
      error: "Для круга на карте заполните широту, долготу и радиус или оставьте все три поля пустыми.",
    };
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { error: "Проверьте координаты: широта от −90 до 90, долгота от −180 до 180." };
  }
  if (radiusKm < 0.1 || radiusKm > 500) {
    return { error: "Радиус зоны должен быть от 0,1 до 500 км." };
  }
  return { values };
}

async function handleApi(req, res, url) {
  const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
  if (mutating && !checkSameOrigin(req)) {
    sendJson(res, 403, { error: "Недопустимый источник запроса" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/public/config") {
    const settingsRows = db.prepare("SELECT key,value FROM settings").all();
    const settings = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]));
    delete settings.calculatorConfig;
    settings.serviceAreas = db.prepare(
      "SELECT id,name,type,region,explanation,latitude,longitude,radius_km FROM service_areas WHERE status='active' ORDER BY sort_order ASC,id ASC"
    ).all();
    try {
      settings.works = settings.works ? JSON.parse(settings.works) : [];
    } catch {
      settings.works = [];
    }
    const calculator = getCalculatorConfig();
    settings.calculatorConfig = calculator.config;
    settings.calculatorConfigError = calculator.error;
    sendJson(res, 200, settings);
    return;
  }

  const publicMediaMatch = url.pathname.match(/^\/api\/media\/(\d+)$/);
  if (publicMediaMatch && req.method === "GET") {
    const media = db.prepare("SELECT * FROM media WHERE id=?").get(Number(publicMediaMatch[1]));
    if (!media) {
      sendJson(res, 404, { error: "Файл не найден" });
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(media.mime_type)) {
      sendJson(res, 404, { error: "Файл недоступен" });
      return;
    }
    try {
      const data = await fsp.readFile(path.join(UPLOAD_DIR, media.stored_name));
      res.writeHead(200, {
        "Content-Type": media.mime_type,
        "Content-Length": data.length,
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(data);
      return;
    } catch {
      sendJson(res, 404, { error: "Файл не найден" });
      return;
    }
  }

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    await login(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/leads") {
    await createLead(req, res);
    return;
  }
  if (url.pathname === "/api/auth/me" && req.method === "GET") {
    const session = getSession(req);
    if (!session) {
      sendJson(res, 401, { error: "Требуется вход" });
    } else {
      sendJson(res, 200, { login: session.login, role: session.role, csrfToken: session.csrf_token });
    }
    return;
  }
  if (url.pathname === "/api/auth/logout" && req.method === "POST") {
    const session = getSession(req);
    if (session) {
      if (!requireCsrf(req, res, session)) return;
      db.prepare("DELETE FROM sessions WHERE id=?").run(session.id);
    }
    res.setHeader("Set-Cookie", "admin_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    sendJson(res, 200, { ok: true });
    return;
  }

  if (!url.pathname.startsWith("/api/admin/")) {
    sendJson(res, 404, { error: "Маршрут не найден" });
    return;
  }

  const session = requireAuth(req, res);
  if (!session) return;
  if (mutating && !requireCsrf(req, res, session)) return;

  if (url.pathname === "/api/admin/overview" && req.method === "GET") {
    const [leads, services, types, areas] = [
      db.prepare("SELECT COUNT(*) AS count FROM leads").get().count,
      db.prepare("SELECT COUNT(*) AS count FROM services").get().count,
      db.prepare("SELECT COUNT(*) AS count FROM construction_types").get().count,
      db.prepare("SELECT COUNT(*) AS count FROM service_areas").get().count,
    ];
    const newLeads = db.prepare("SELECT COUNT(*) AS count FROM leads WHERE status='new'").get().count;
    sendJson(res, 200, { newLeads, leads, services, types, areas });
    return;
  }

  if (url.pathname === "/api/admin/clients" && req.method === "GET") {
    sendJson(res, 200, { items: getClientSummaries() });
    return;
  }

  if (url.pathname === "/api/admin/leads/export.xlsx" && req.method === "GET") {
    const maximumDataRows = 1_048_575;
    const leadCount = db.prepare("SELECT COUNT(*) AS count FROM leads").get().count;
    if (leadCount > maximumDataRows) {
      sendJson(res, 413, { error: "Слишком много записей для одного файла Excel." });
      return;
    }
    const leads = db.prepare(
      `SELECT l.id,l.created_at,l.name,l.phone,l.location,l.service,l.comment,l.scenario,l.status,
       COUNT(a.id) AS attachment_count
       FROM leads l LEFT JOIN lead_attachments a ON a.lead_id=l.id
       GROUP BY l.id ORDER BY l.created_at DESC,l.id DESC`
    ).all();
    const clients = getClientSummaries();

    const statusLabels = {
      new: "Новая",
      in_progress: "В работе",
      done: "Завершена",
      archived: "Архив",
    };
    const leadRows = [
      ["№ заявки", "Дата", "Имя", "Телефон", "Населённый пункт / адрес", "Услуга", "Комментарий", "Сценарий", "Статус", "Вложения"],
      ...leads.map((lead) => [
        Number(lead.id),
        formatDateDmy(lead.created_at),
        lead.name,
        lead.phone,
        lead.location,
        lead.service,
        lead.comment,
        lead.scenario === "measure" ? "Нужен замер" : "Есть размеры",
        statusLabels[lead.status] || lead.status,
        Number(lead.attachment_count),
      ]),
    ];
    const clientRows = [
      ["Имя (последняя заявка)", "Телефон", "Первое обращение", "Последнее обращение", "Количество заявок"],
      ...clients.map((client) => [
        client.name,
        client.phone,
        formatDateDmy(client.first_request_at),
        formatDateDmy(client.last_request_at),
        client.request_count,
      ]),
    ];
    const workbook = createXlsxWorkbook([
      { name: "Заявки", rows: leadRows },
      { name: "Клиенты", rows: clientRows },
    ]);

    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="zayavki-i-klienty.xlsx"',
      "Content-Length": workbook.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(workbook);
    return;
  }

  if (url.pathname === "/api/admin/leads" && req.method === "GET") {
    const status = url.searchParams.get("status");
    const query = status
      ? db.prepare("SELECT * FROM leads WHERE status=? ORDER BY created_at DESC").all(status)
      : db.prepare("SELECT * FROM leads ORDER BY created_at DESC").all();
    sendJson(res, 200, { items: query });
    return;
  }

  const leadMatch = url.pathname.match(/^\/api\/admin\/leads\/(\d+)$/);
  if (leadMatch) {
    const id = Number(leadMatch[1]);
    if (req.method === "GET") {
      const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(id);
      if (!lead) {
        sendJson(res, 404, { error: "Заявка не найдена" });
        return;
      }
      const attachments = db.prepare("SELECT id,original_name,mime_type,size,created_at FROM lead_attachments WHERE lead_id=?").all(id);
      sendJson(res, 200, { item: lead, attachments });
      return;
    }
    if (req.method === "PATCH") {
      const body = await parseJson(req);
      const status = cleanText(body.status);
      if (!isValidStatus(status, ["new", "in_progress", "done", "archived"])) {
        sendJson(res, 400, { error: "Недопустимый статус заявки" });
        return;
      }
      db.prepare("UPDATE leads SET status=?,updated_at=? WHERE id=?").run(status, now(), id);
      audit(session, "update_status", "lead", id, status);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  const attachmentMatch = url.pathname.match(/^\/api\/admin\/attachments\/(\d+)$/);
  if (attachmentMatch && req.method === "GET") {
    const attachment = db.prepare("SELECT * FROM lead_attachments WHERE id=?").get(Number(attachmentMatch[1]));
    if (!attachment) {
      sendJson(res, 404, { error: "Вложение не найдено" });
      return;
    }
    const filePath = path.join(UPLOAD_DIR, attachment.stored_name);
    try {
      const data = await fsp.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": attachment.mime_type,
        "Content-Disposition": `attachment; filename="${encodeURIComponent(attachment.original_name)}"`,
        "Content-Length": data.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(data);
      return;
    } catch {
      sendJson(res, 404, { error: "Файл не найден" });
      return;
    }
  }

  if (url.pathname === "/api/admin/services" && ["GET", "POST"].includes(req.method)) {
    if (req.method === "GET") {
      sendJson(res, 200, {
        items: db.prepare("SELECT * FROM services ORDER BY sort_order ASC, id ASC").all(),
      });
      return;
    }
    await saveService(req, res, session);
    return;
  }

  const serviceMatch = url.pathname.match(/^\/api\/admin\/services\/(\d+)$/);
  if (serviceMatch) {
    const id = Number(serviceMatch[1]);
    if (req.method === "GET") {
      const item = db.prepare("SELECT * FROM services WHERE id=?").get(id);
      sendJson(res, item ? 200 : 404, item ? { item } : { error: "Услуга не найдена" });
      return;
    }
    if (req.method === "PUT") {
      await saveService(req, res, session, id);
      return;
    }
    if (req.method === "DELETE") {
      db.prepare("UPDATE services SET status='archived',updated_at=? WHERE id=?").run(now(), id);
      audit(session, "archive", "service", id);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  if (url.pathname === "/api/admin/types" && ["GET", "POST"].includes(req.method)) {
    if (req.method === "GET") {
      sendJson(res, 200, {
        items: db.prepare("SELECT * FROM construction_types ORDER BY sort_order ASC, id ASC").all(),
      });
      return;
    }
    await saveConstructionType(req, res, session);
    return;
  }

  const typeMatch = url.pathname.match(/^\/api\/admin\/types\/(\d+)$/);
  if (typeMatch && req.method === "DELETE") {
    db.prepare("UPDATE construction_types SET status='archived',updated_at=? WHERE id=?").run(now(), Number(typeMatch[1]));
    audit(session, "archive", "construction_type", Number(typeMatch[1]));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/admin/areas" && ["GET", "POST"].includes(req.method)) {
    if (req.method === "GET") {
      sendJson(res, 200, {
        items: db.prepare("SELECT * FROM service_areas ORDER BY sort_order ASC, id ASC").all(),
      });
      return;
    }
    const body = await parseJson(req);
    const name = cleanText(body.name, 200);
    if (!name) {
      sendJson(res, 400, { error: "Укажите название зоны" });
      return;
    }
    const mapFields = parseAreaMapFields(body);
    if (mapFields.error) {
      sendJson(res, 400, { error: mapFields.error });
      return;
    }
    const status = body.status === "inactive" ? "inactive" : "active";
    const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;
    const type = ["city", "district", "region"].includes(body.type) ? body.type : "city";
    const region = cleanText(body.region, 200);
    const explanation = cleanText(body.explanation, 1000);
    const { latitude, longitude, radiusKm } = mapFields.values;
    const id = db.prepare(
      "INSERT INTO service_areas (name,type,region,explanation,latitude,longitude,radius_km,status,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).run(name, type, region, explanation, latitude, longitude, radiusKm, status, sortOrder, now(), now()).lastInsertRowid;
    audit(session, "create", "service_area", id);
    sendJson(res, 201, { id: Number(id) });
    return;
  }

  const areaMatch = url.pathname.match(/^\/api\/admin\/areas\/(\d+)$/);
  if (areaMatch && ["PUT", "DELETE"].includes(req.method)) {
    const id = Number(areaMatch[1]);
    if (req.method === "DELETE") {
      db.prepare("DELETE FROM service_areas WHERE id=?").run(id);
      audit(session, "delete", "service_area", id);
      sendJson(res, 200, { ok: true });
      return;
    }
    const body = await parseJson(req);
    const name = cleanText(body.name, 200);
    if (!name) {
      sendJson(res, 400, { error: "Укажите название зоны" });
      return;
    }
    const mapFields = parseAreaMapFields(body);
    if (mapFields.error) {
      sendJson(res, 400, { error: mapFields.error });
      return;
    }
    const type = ["city", "district", "region"].includes(body.type) ? body.type : "city";
    const region = cleanText(body.region, 200);
    const explanation = cleanText(body.explanation, 1000);
    const { latitude, longitude, radiusKm } = mapFields.values;
    db.prepare(
      "UPDATE service_areas SET name=?,type=?,region=?,explanation=?,latitude=?,longitude=?,radius_km=?,status=?,sort_order=?,updated_at=? WHERE id=?"
    ).run(name, type, region, explanation, latitude, longitude, radiusKm,
      body.status === "inactive" ? "inactive" : "active",
      Number.isInteger(body.sort_order) ? body.sort_order : 0, now(), id);
    audit(session, "update", "service_area", id);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/admin/calculator" && ["GET", "PUT"].includes(req.method)) {
    if (req.method === "GET") {
      sendJson(res, 200, getCalculatorConfig());
      return;
    }
    const body = await parseJson(req);
    const error = validateCalculatorConfig(body.config);
    if (error) {
      sendJson(res, 400, { error });
      return;
    }
    db.prepare(
      "INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at"
    ).run("calculatorConfig", JSON.stringify(body.config), now());
    audit(session, "update", "calculator");
    sendJson(res, 200, { ok: true, config: body.config });
    return;
  }

  if (url.pathname === "/api/admin/settings" && ["GET", "PUT"].includes(req.method)) {
    if (req.method === "GET") {
      const rows = db.prepare("SELECT key,value FROM settings").all();
      sendJson(res, 200, { items: Object.fromEntries(rows.map((row) => [row.key, row.value])) });
      return;
    }
    const body = await parseJson(req);
    const allowed = new Set([
      "companyName", "phone", "phoneLink", "email", "telegram", "whatsapp",
      "workingHours", "address", "region", "formEndpoint", "privacyUrl", "siteUrl",
    ]);
    if (typeof body.siteUrl === "string" && body.siteUrl.trim()) {
      let siteUrl;
      try {
        siteUrl = new URL(body.siteUrl.trim());
      } catch {
        sendJson(res, 400, { error: "Укажите основной домен в формате https://example.com" });
        return;
      }
      if (siteUrl.protocol !== "https:" || siteUrl.username || siteUrl.password ||
          (siteUrl.pathname !== "/" && siteUrl.pathname !== "") ||
          siteUrl.search || siteUrl.hash) {
        sendJson(res, 400, { error: "Укажите только основной HTTPS-домен без пути и параметров" });
        return;
      }
    }
    for (const [key, value] of Object.entries(body)) {
      if (allowed.has(key) && !isSafeSettingUrl(key, value)) {
        sendJson(res, 400, { error: `Недопустимый формат настройки «${key}»` });
        return;
      }
    }
    const statement = db.prepare(
      "INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at"
    );
    for (const [key, value] of Object.entries(body)) {
      if (allowed.has(key)) {
        statement.run(key, cleanText(value, 2000), now());
      }
    }
    audit(session, "update", "settings");
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/admin/audit" && req.method === "GET") {
    sendJson(res, 200, {
      items: db.prepare(
        "SELECT a.*,u.login FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 100"
      ).all(),
    });
    return;
  }

  if (url.pathname === "/api/admin/media" && req.method === "GET") {
    sendJson(res, 200, {
      items: db.prepare("SELECT id,original_name,mime_type,size,created_at FROM media ORDER BY id DESC").all(),
    });
    return;
  }

  if (url.pathname === "/api/admin/media" && req.method === "POST") {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.includes("multipart/form-data")) {
      sendJson(res, 415, { error: "Используйте multipart/form-data" });
      return;
    }
    const body = await readBody(req);
    const parsed = parseMultipart(req, body);
    const file = parsed.files.find((item) => item.name === "file");
    if (!file) {
      sendJson(res, 400, { error: "Выберите файл" });
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimeType)) {
      sendJson(res, 400, { error: "Разрешены только JPG, PNG и WebP" });
      return;
    }
    if (file.data.length > 5 * 1024 * 1024) {
      sendJson(res, 413, { error: "Файл больше 5 МБ" });
      return;
    }
    if (detectActualMime(file) !== file.mimeType) {
      sendJson(res, 400, { error: "MIME-тип файла не соответствует содержимому" });
      return;
    }
    const storedName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${path.extname(file.filename)}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, storedName), file.data, { flag: "wx", mode: 0o600 });
    const result = db.prepare(
      "INSERT INTO media (original_name,stored_name,mime_type,size,created_at) VALUES (?,?,?,?,?)"
    ).run(cleanText(file.filename, 255), storedName, file.mimeType, file.data.length, now());
    audit(session, "upload", "media", result.lastInsertRowid);
    sendJson(res, 201, { id: Number(result.lastInsertRowid) });
    return;
  }

  sendJson(res, 404, { error: "Маршрут не найден" });
}

async function login(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Метод не поддерживается" });
    return;
  }
  const ip = req.socket.remoteAddress || "unknown";
  const attempts = loginAttempts.get(ip) || { count: 0, until: 0 };
  if (attempts.until > Date.now()) {
    sendJson(res, 429, { error: "Слишком много попыток входа" });
    return;
  }

  let body;
  try {
    body = await parseJson(req);
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }

  const loginName = cleanText(body.login, 200);
  const password = String(body.password || "");
  const user = db.prepare(
    "SELECT id,password_hash,role,active FROM users WHERE login=?"
  ).get(loginName);

  if (!user || user.active !== 1 || !verifyPassword(password, user.password_hash)) {
    attempts.count += 1;
    if (attempts.count >= 5) attempts.until = Date.now() + 15 * 60 * 1000;
    loginAttempts.set(ip, attempts);
    sendJson(res, 401, { error: "Неверный логин или пароль" });
    return;
  }

  loginAttempts.delete(ip);
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  db.prepare(
    "INSERT INTO sessions (user_id,token_hash,csrf_token,expires_at,created_at) VALUES (?,?,?,?,?)"
  ).run(user.id, tokenHash(rawToken), csrfToken, expires, now());

  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie",
    `admin_session=${rawToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${secure}`);
  sendJson(res, 200, { login: loginName, role: user.role, csrfToken });
}

function detectActualMime(file) {
  const data = file.data;
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }
  if (data.length >= 8 &&
      data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 &&
      data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a) {
    return "image/png";
  }
  if (data.length >= 12 &&
      data.subarray(0, 4).toString("ascii") === "RIFF" &&
      data.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (data.subarray(0, Math.min(data.length, 1024)).toString("latin1").includes("%PDF-")) {
    return "application/pdf";
  }
  if (data.length >= 8 &&
      data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) {
    return "application/msword";
  }
  if (data.length >= 4 &&
      data[0] === 0x50 && data[1] === 0x4b &&
      (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07) &&
      (data[3] === 0x04 || data[3] === 0x06 || data[3] === 0x08)) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return "application/octet-stream";
}

async function createLead(req, res) {
  const privacyUrl = getSetting("privacyUrl");
  if (!privacyUrl || !isSafeSettingUrl("privacyUrl", privacyUrl)) {
    sendJson(res, 503, { error: "Форма временно недоступна." });
    return;
  }

  const ip = req.socket.remoteAddress || "unknown";
  const attempts = leadAttempts.get(ip) || { count: 0, until: 0 };
  if (attempts.until > Date.now()) {
    sendJson(res, 429, { error: "Слишком много заявок. Повторите попытку позже." });
    return;
  }

  const contentType = req.headers["content-type"] || "";
  let fields = {};
  let files = [];

  if (contentType.includes("application/json")) {
    fields = await parseJson(req);
  } else if (contentType.includes("multipart/form-data")) {
    const body = await readBody(req);
    const parsed = parseMultipart(req, body);
    fields = parsed.fields;
    files = parsed.files;
  } else {
    sendJson(res, 415, { error: "Поддерживается JSON или multipart/form-data" });
    return;
  }

  const name = cleanText(fields.name, 200);
  const phone = cleanText(fields.phone, 100);
  const scenario = fields.scenario === "measure" ? "measure" : "sizes";
  const location = cleanText(fields.location, 300);
  const service = cleanText(fields.service, 200);
  const comment = cleanText(fields.comment, 3000);
  const consent = fields.consent === true ||
    fields.consent === "true" ||
    fields.consent === "on" ||
    fields.consent === "1";
  const consentText =
    "Согласен на обработку данных и передачу заявки с вложениями менеджеру в Telegram, если он подключён";

  if (cleanText(fields.website, 200)) {
    sendJson(res, 200, { id: null });
    return;
  }
  if (!name || !phone) {
    sendJson(res, 400, { error: "Укажите имя и телефон" });
    return;
  }
  if (scenario === "measure" && !location) {
    sendJson(res, 400, { error: "Укажите населённый пункт или адрес" });
    return;
  }
  if (phone.replace(/\D/g, "").length < 6) {
    sendJson(res, 400, { error: "Укажите телефон в доступном для связи формате" });
    return;
  }
  if (!consent) {
    sendJson(res, 400, { error: "Подтвердите согласие на обработку персональных данных" });
    return;
  }
  if (files.length > MAX_ATTACHMENTS) {
    sendJson(res, 400, { error: "Можно прикрепить не более трёх файлов" });
    return;
  }

  let leadId;
  const storedFiles = [];
  const telegramAttachments = [];
  db.exec("BEGIN");
  try {
    leadId = db.prepare(
      `INSERT INTO leads (name,phone,location,service,comment,scenario,status,consent_at,consent_text,source_ip_hash,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      name,
      phone,
      location,
      service,
      comment,
      scenario,
      "new",
      now(),
      consentText,
      crypto.createHash("sha256").update(ip).digest("hex"),
      now(),
      now()
    ).lastInsertRowid;

    for (const file of files) {
      const actualMime = detectActualMime(file);
      if (!allowedAttachmentTypes.has(actualMime)) {
        throw Object.assign(new Error("Недопустимый формат файла"), { status: 400 });
      }
      if (file.mimeType !== "application/octet-stream" && file.mimeType !== actualMime) {
        throw Object.assign(new Error("MIME-тип файла не соответствует содержимому"), { status: 400 });
      }
      if (file.data.length > MAX_ATTACHMENT_SIZE) {
        throw Object.assign(new Error("Файл больше 5 МБ"), { status: 413 });
      }
      const storedName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${path.extname(file.filename)}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, storedName), file.data, { flag: "wx", mode: 0o600 });
      storedFiles.push(storedName);
      const telegramFilename = cleanText(path.basename(file.filename), 255)
        .replace(/[\u0000-\u001f\u007f]/g, "_") || "attachment";
      telegramAttachments.push({
        filename: telegramFilename,
        mimeType: actualMime,
        data: file.data,
      });
      db.prepare(
        `INSERT INTO lead_attachments (lead_id,original_name,stored_name,mime_type,size,created_at)
         VALUES (?,?,?,?,?,?)`
      ).run(leadId, cleanText(file.filename, 255), storedName, actualMime, file.data.length, now());
    }
    db.prepare(
      `INSERT INTO notification_outbox (lead_id,channel,status,attempts,last_error,created_at,sent_at)
       VALUES (?,?,'pending',0,'',?,?)`
    ).run(leadId, "", now(), "");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    for (const storedName of storedFiles) {
      fs.rmSync(path.join(UPLOAD_DIR, storedName), { force: true });
    }
    throw error;
  }
  attempts.count += 1;
  if (attempts.count >= 10) attempts.until = Date.now() + 10 * 60 * 1000;
  leadAttempts.set(ip, attempts);
  const telegramSent = await sendTelegramLeadNotice({
    id: Number(leadId),
    name,
    phone,
    scenario,
    location,
    service,
    comment,
    consent,
  }, telegramAttachments);
  if (telegramSent !== null) {
    db.prepare(
      `UPDATE notification_outbox
       SET channel='telegram',status=?,attempts=attempts+1,last_error=?,sent_at=?
       WHERE lead_id=?`
    ).run(
      telegramSent ? "sent" : "failed",
      telegramSent ? "" : "One or more Telegram notifications failed.",
      telegramSent ? now() : "",
      leadId
    );
  }
  sendJson(res, 201, { id: Number(leadId) });
}

async function saveService(req, res, session, id = null) {
  const body = await parseJson(req);
  const name = cleanText(body.name, 200);
  if (!name) {
    sendJson(res, 400, { error: "Укажите название услуги" });
    return;
  }
  const slug = cleanText(body.slug, 200);
  if (!slug) {
    sendJson(res, 400, { error: "Укажите slug услуги" });
    return;
  }
  const status = ["draft", "published", "archived"].includes(body.status) ? body.status : "draft";
  const values = [
    name,
    slug,
    cleanText(body.short_description, 1000),
    cleanText(body.body, 20000),
    cleanText(body.h1, 300),
    cleanText(body.seo_title, 300),
    cleanText(body.seo_description, 500),
    status,
    Number.isInteger(body.sort_order) ? body.sort_order : 0,
    cleanText(body.image_path, 500),
  ];

  if (id) {
    db.prepare(
      `UPDATE services SET name=?,slug=?,short_description=?,body=?,h1=?,seo_title=?,seo_description=?,
       status=?,sort_order=?,image_path=?,updated_at=? WHERE id=?`
    ).run(...values, now(), id);
    audit(session, "update", "service", id);
  } else {
    const result = db.prepare(
      `INSERT INTO services (name,slug,short_description,body,h1,seo_title,seo_description,status,sort_order,image_path,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(...values, now(), now());
    id = result.lastInsertRowid;
    audit(session, "create", "service", id);
  }
  sendJson(res, id ? 200 : 201, { id: Number(id) });
}

async function saveConstructionType(req, res, session) {
  const body = await parseJson(req);
  const name = cleanText(body.name, 200);
  const slug = cleanText(body.slug, 200);
  if (!name || !slug) {
    sendJson(res, 400, { error: "Укажите название и slug типа конструкции" });
    return;
  }
  const priceMode = ["fixed", "range", "from", "request"].includes(body.price_mode)
    ? body.price_mode : "request";
  const status = ["draft", "published", "archived"].includes(body.status) ? body.status : "draft";
  const serviceId = Number.isInteger(body.service_id) ? body.service_id : null;

  const result = db.prepare(
    `INSERT INTO construction_types
     (service_id,name,slug,description,price_mode,price_value,price_explanation,status,sort_order,seo_title,seo_description,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    serviceId,
    name,
    slug,
    cleanText(body.description, 3000),
    priceMode,
    cleanText(body.price_value, 500),
    cleanText(body.price_explanation, 1000),
    status,
    Number.isInteger(body.sort_order) ? body.sort_order : 0,
    cleanText(body.seo_title, 300),
    cleanText(body.seo_description, 500),
    now(),
    now()
  );
  audit(session, "create", "construction_type", result.lastInsertRowid);
  sendJson(res, 201, { id: Number(result.lastInsertRowid) });
}

async function main() {
  await bootstrapAdmin();
  if (TELEGRAM_BOT_TOKEN && TELEGRAM_RECIPIENT_IDS.length === 0) {
    console.warn("Telegram notifications are disabled: no recipients are configured.");
  } else if (!TELEGRAM_BOT_TOKEN && TELEGRAM_RECIPIENT_IDS.length > 0) {
    console.warn("Telegram notifications are disabled: TELEGRAM_BOT_TOKEN is not configured.");
  }
  try {
    await createDatabaseBackup();
  } catch (error) {
    console.error(`Initial SQLite backup failed: ${error.message}`);
  }
  const backupTimer = setInterval(() => {
    createDatabaseBackup().catch((error) => {
      console.error(`Scheduled SQLite backup failed: ${error.message}`);
    });
  }, DATABASE_BACKUP_INTERVAL_HOURS * 60 * 60 * 1000);
  backupTimer.unref();
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Site and admin listening on http://127.0.0.1:${PORT}`);
  });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
