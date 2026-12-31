const canvas = document.getElementById("editorCanvas");
const context = canvas.getContext("2d");
const items = [];
const STORAGE_KEY = "editor-termico-printers-v1";
const PAPER_DOTS = { 58: 384, 80: 576 };

let selectedId = null;
let paperWidth = 80;
let zoom = 1;
let dragState = null;
let toastTimer = null;
let printers = loadPrinters();

function loadPrinters() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter((item) =>
      item && typeof item.id === "string" && typeof item.name === "string" &&
      typeof item.ip === "string" && Number.isInteger(Number(item.port))
    ) : [];
  } catch {
    return [];
  }
}

function savePrinters() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(printers));
}

function currentPrinter() {
  const selectedIdFromStorage = localStorage.getItem(`${STORAGE_KEY}:selected`);
  return printers.find((printer) => printer.id === selectedIdFromStorage) || null;
}

function selectedItem() {
  return items.find((item) => item.id === selectedId) || null;
}

function measureText(item) {
  context.font = `${item.bold ? "700 " : ""}${item.fontSize}px Arial, sans-serif`;
  const lines = item.text.split("\n");
  const width = Math.max(1, ...lines.map((line) => context.measureText(line).width));
  return { width, height: Math.max(1, lines.length) * item.fontSize * 1.22 };
}

function itemBounds(item) {
  if (item.type === "image") {
    return { x: item.x, y: item.y, width: item.width, height: item.height };
  }
  const size = measureText(item);
  let x = item.x;
  if (item.align === "center") x -= size.width / 2;
  if (item.align === "right") x -= size.width;
  return { x, y: item.y, width: size.width, height: size.height };
}

function draw(includeSelection = true) {
  canvas.width = PAPER_DOTS[paperWidth];
  const height = Math.max(720, ...items.map((item) => {
    const bounds = itemBounds(item);
    return Math.ceil(bounds.y + bounds.height + 48);
  }));
  canvas.height = Math.min(height, 10000);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  for (const item of items) {
    if (item.type === "text") {
      context.font = `${item.bold ? "700 " : ""}${item.fontSize}px Arial, sans-serif`;
      context.textBaseline = "top";
      context.textAlign = item.align;
      context.fillStyle = "#000";
      const lines = item.text.split("\n");
      lines.forEach((line, index) => {
        context.fillText(line, item.x, item.y + index * item.fontSize * 1.22);
      });
    } else if (item.image.complete && item.image.naturalWidth) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(item.image, item.x, item.y, item.width, item.height);
    }

    if (includeSelection && item.id === selectedId) {
      const bounds = itemBounds(item);
      context.save();
      context.strokeStyle = "#4a6bea";
      context.lineWidth = 2;
      context.setLineDash([6, 5]);
      context.strokeRect(bounds.x - 4, bounds.y - 4, bounds.width + 8, bounds.height + 8);
      context.restore();
    }
  }

  canvas.style.width = `${Math.round(360 * zoom)}px`;
  document.getElementById("canvasSize").textContent = `${paperWidth} mm · ${canvas.width} px`;
  document.getElementById("paperMetaWidth").textContent = `${paperWidth} MM`;
  document.getElementById("zoomValue").textContent = `${Math.round(zoom * 100)}%`;
  document.getElementById("documentSummary").textContent =
    `${items.length ? `${items.length} elemento${items.length === 1 ? "" : "s"}` : "Etiqueta em branco"} · ${paperWidth} mm`;
  updateSelectionPanel();
}

function updateSelectionPanel() {
  const panel = document.getElementById("selectionPanel");
  const item = selectedItem();
  panel.hidden = !item;
  if (!item) return;
  const isText = item.type === "text";
  document.getElementById("textOptions").hidden = !isText;
  if (isText) {
    document.getElementById("selectedText").value = item.text;
    document.getElementById("fontSize").value = item.fontSize;
    document.getElementById("fontSizeValue").textContent = `${item.fontSize} px`;
    document.getElementById("boldText").checked = item.bold;
    document.getElementById("alignText").value = item.align;
  }
}

function addText() {
  const item = {
    id: crypto.randomUUID(),
    type: "text",
    text: "Seu texto",
    x: 26,
    y: Math.min(canvas.height - 60, 40 + items.length * 42),
    fontSize: 32,
    bold: false,
    align: "left",
  };
  items.push(item);
  selectedId = item.id;
  draw();
}

function showToast(message, kind = "", duration = 3500) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.className = `toast ${kind}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, duration);
}

function pointFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

function hitTest(point) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    const bounds = itemBounds(item);
    if (point.x >= bounds.x - 5 && point.x <= bounds.x + bounds.width + 5 &&
        point.y >= bounds.y - 5 && point.y <= bounds.y + bounds.height + 5) return item;
  }
  return null;
}

function makePrintBitmap() {
  draw(false);
  try {
    const width = canvas.width;
    const height = items.length
      ? Math.min(canvas.height, Math.max(...items.map((item) => {
        const bounds = itemBounds(item);
        return Math.ceil(bounds.y + bounds.height + 24);
      })))
      : 64;
    const image = context.getImageData(0, 0, width, height);
    const bytesPerRow = Math.ceil(width / 8);
    const bitmap = new Uint8Array(bytesPerRow * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        const luminance = image.data[offset] * 0.299 +
          image.data[offset + 1] * 0.587 + image.data[offset + 2] * 0.114;
        if (luminance < 160) bitmap[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bitmap.length; i += chunkSize) {
      binary += String.fromCharCode(...bitmap.subarray(i, i + chunkSize));
    }
    return { width, height, bitmap: btoa(binary) };
  } finally {
    draw();
  }
}

async function callPrinterApi(route, printer, payload = {}) {
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ip: printer.ip, port: Number(printer.port), ...payload }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Falha ao falar com a impressora.");
  return result;
}

function renderPrinterList() {
  const list = document.getElementById("printerList");
  list.replaceChildren();
  const active = currentPrinter();
  for (const printer of printers) {
    const card = document.createElement("div");
    card.className = `printer-card${active && active.id === printer.id ? " selected" : ""}`;
    const info = document.createElement("div");
    info.className = "printer-info";
    const name = document.createElement("strong");
    name.textContent = printer.name;
    const address = document.createElement("span");
    address.textContent = `${printer.ip}:${printer.port}`;
    info.append(name, address);

    const actions = document.createElement("div");
    actions.className = "printer-card-actions";
    const test = document.createElement("button");
    test.type = "button";
    test.textContent = "Testar";
    test.addEventListener("click", async () => {
      test.disabled = true;
      try {
        await callPrinterApi("/api/test", printer);
        showToast(`Conexão com ${printer.name} estabelecida.`, "success");
      } catch (error) {
        showToast(error.message, "error", 6000);
      } finally {
        test.disabled = false;
      }
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "Editar";
    edit.addEventListener("click", () => fillPrinterForm(printer));
    const choose = document.createElement("button");
    choose.type = "button";
    choose.className = "choose-printer";
    choose.textContent = active && active.id === printer.id ? "Selecionada" : "Usar";
    choose.addEventListener("click", () => {
      localStorage.setItem(`${STORAGE_KEY}:selected`, printer.id);
      updatePrinterStatus();
      renderPrinterList();
      showToast(`${printer.name} selecionada.`, "success");
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Excluir";
    remove.addEventListener("click", () => {
      printers = printers.filter((candidate) => candidate.id !== printer.id);
      if (active && active.id === printer.id) {
        localStorage.removeItem(`${STORAGE_KEY}:selected`);
      }
      savePrinters();
      updatePrinterStatus();
      renderPrinterList();
      showToast(`${printer.name} removida.`, "success");
    });
    actions.append(test, edit, choose, remove);
    card.append(info, actions);
    list.append(card);
  }
}

function fillPrinterForm(printer) {
  document.getElementById("editingPrinterId").value = printer.id;
  document.getElementById("printerName").value = printer.name;
  document.getElementById("printerIp").value = printer.ip;
  document.getElementById("printerPort").value = printer.port;
  document.getElementById("formTitle").textContent = "Editar impressora";
  document.getElementById("cancelEdit").hidden = false;
  document.querySelector("#printerForm button[type='submit']").textContent = "Salvar alterações";
}

function resetPrinterForm() {
  document.getElementById("printerForm").reset();
  document.getElementById("editingPrinterId").value = "";
  document.getElementById("printerPort").value = "9100";
  document.getElementById("formTitle").textContent = "Cadastrar impressora";
  document.getElementById("cancelEdit").hidden = true;
  document.querySelector("#printerForm button[type='submit']").textContent = "Salvar impressora";
  document.getElementById("printerFormError").hidden = true;
}

function updatePrinterStatus() {
  const printer = currentPrinter();
  document.getElementById("printerStatus").textContent =
    printer ? printer.name : "Nenhuma impressora selecionada";
  document.querySelector(".connection-dot").classList.toggle("connected", Boolean(printer));
}

document.getElementById("addText").addEventListener("click", addText);
document.getElementById("imageInput").addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const image = new Image();
  image.onload = () => {
    const maxWidth = canvas.width - 48;
    const scale = Math.min(1, maxWidth / image.naturalWidth);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const item = {
      id: crypto.randomUUID(), type: "image", image,
      x: Math.max(0, (canvas.width - width) / 2),
      y: Math.min(canvas.height - 40, 40 + items.length * 30),
      width, height,
    };
    items.push(item);
    selectedId = item.id;
    draw();
    URL.revokeObjectURL(image.src);
    event.target.value = "";
  };
  image.onerror = () => showToast("Não foi possível abrir esta imagem.", "error");
  image.src = URL.createObjectURL(file);
});

canvas.addEventListener("pointerdown", (event) => {
  const point = pointFromEvent(event);
  const item = hitTest(point);
  selectedId = item ? item.id : null;
  if (item) {
    dragState = { item, startX: point.x, startY: point.y, x: item.x, y: item.y };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("dragging");
  }
  draw();
});
canvas.addEventListener("pointermove", (event) => {
  if (!dragState) return;
  const point = pointFromEvent(event);
  dragState.item.x = Math.max(0, Math.min(canvas.width, dragState.x + point.x - dragState.startX));
  dragState.item.y = Math.max(0, dragState.y + point.y - dragState.startY);
  draw();
});
function stopDragging() {
  dragState = null;
  canvas.classList.remove("dragging");
}
canvas.addEventListener("pointerup", stopDragging);
canvas.addEventListener("pointercancel", stopDragging);
canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const item = hitTest(pointFromEvent(event));
  if (!item) return;
  const index = items.findIndex((candidate) => candidate.id === item.id);
  items.splice(index, 1);
  if (selectedId === item.id) selectedId = null;
  draw();
});

document.getElementById("selectedText").addEventListener("input", (event) => {
  const item = selectedItem();
  if (item && item.type === "text") { item.text = event.target.value; draw(); }
});
document.getElementById("fontSize").addEventListener("input", (event) => {
  const item = selectedItem();
  if (item && item.type === "text") {
    item.fontSize = Number(event.target.value);
    document.getElementById("fontSizeValue").textContent = `${item.fontSize} px`;
    draw();
  }
});
document.getElementById("boldText").addEventListener("change", (event) => {
  const item = selectedItem();
  if (item && item.type === "text") { item.bold = event.target.checked; draw(); }
});
document.getElementById("alignText").addEventListener("change", (event) => {
  const item = selectedItem();
  if (item && item.type === "text") { item.align = event.target.value; draw(); }
});
document.getElementById("deleteSelected").addEventListener("click", () => {
  const index = items.findIndex((item) => item.id === selectedId);
  if (index >= 0) items.splice(index, 1);
  selectedId = null;
  draw();
});
document.getElementById("paperWidth").addEventListener("change", (event) => {
  const oldWidth = canvas.width;
  paperWidth = Number(event.target.value);
  const ratio = canvas.width / oldWidth;
  for (const item of items) {
    item.x *= ratio;
    item.y *= ratio;
    if (item.type === "image") { item.width *= ratio; item.height *= ratio; }
  }
  draw();
});
document.getElementById("zoomOut").addEventListener("click", () => { zoom = Math.max(0.5, zoom - 0.1); draw(); });
document.getElementById("zoomIn").addEventListener("click", () => { zoom = Math.min(1.5, zoom + 0.1); draw(); });
document.getElementById("clearCanvas").addEventListener("click", () => {
  if (!items.length || confirm("Limpar todo o conteúdo da etiqueta?")) {
    items.splice(0);
    selectedId = null;
    draw();
  }
});
document.getElementById("downloadImage").addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = `etiqueta-${paperWidth}mm.png`;
  draw(false);
  try {
    link.href = canvas.toDataURL("image/png");
  } finally {
    draw();
  }
  link.click();
});
document.getElementById("printButton").addEventListener("click", async (event) => {
  const printer = currentPrinter();
  if (!printer) {
    openPrinterModal();
    showToast("Cadastre e selecione uma impressora antes de imprimir.", "error");
    return;
  }
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Enviando...";
  try {
    await callPrinterApi("/api/print", printer, makePrintBitmap());
    showToast(`Trabalho enviado para ${printer.name}.`, "success");
  } catch (error) {
    showToast(error.message, "error", 7000);
  } finally {
    button.disabled = false;
    button.innerHTML = '<span aria-hidden="true">▣</span> Imprimir etiqueta';
  }
});

const modal = document.getElementById("printerModal");
function openPrinterModal() {
  resetPrinterForm();
  renderPrinterList();
  modal.hidden = false;
  document.getElementById("printerName").focus();
}
document.getElementById("openPrinters").addEventListener("click", openPrinterModal);
document.getElementById("closePrinters").addEventListener("click", () => { modal.hidden = true; });
modal.addEventListener("click", (event) => { if (event.target === modal) modal.hidden = true; });
document.getElementById("cancelEdit").addEventListener("click", resetPrinterForm);
document.getElementById("printerForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = document.getElementById("editingPrinterId").value;
  const printer = {
    id: id || crypto.randomUUID(),
    name: document.getElementById("printerName").value.trim(),
    ip: document.getElementById("printerIp").value.trim(),
    port: Number(document.getElementById("printerPort").value),
  };
  const error = document.getElementById("printerFormError");
  if (!printer.name || !printer.ip || !Number.isInteger(printer.port) || printer.port < 1 || printer.port > 65535) {
    error.textContent = "Preencha o nome, o IP e uma porta válida.";
    error.hidden = false;
    return;
  }
  const existingIndex = printers.findIndex((item) => item.id === printer.id);
  if (existingIndex >= 0) printers[existingIndex] = printer;
  else printers.push(printer);
  savePrinters();
  if (!currentPrinter()) localStorage.setItem(`${STORAGE_KEY}:selected`, printer.id);
  resetPrinterForm();
  updatePrinterStatus();
  renderPrinterList();
  showToast(`${printer.name} salva. Use “Testar” para conferir a conexão.`, "success");
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") modal.hidden = true;
  if ((event.key === "Delete" || event.key === "Backspace") &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName) && selectedId) {
    const index = items.findIndex((item) => item.id === selectedId);
    if (index >= 0) items.splice(index, 1);
    selectedId = null;
    draw();
  }
});

updatePrinterStatus();
draw();
