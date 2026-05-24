"use strict";

const canvas = document.querySelector("#puzzleCanvas");
const ctx = canvas.getContext("2d");
const paletteEl = document.querySelector("#palette");
const squareCountEl = document.querySelector("#squareCount");
const showCandidatesEl = document.querySelector("#showCandidates");
const strictPinsEl = document.querySelector("#strictPins");
const showLabelsEl = document.querySelector("#showLabels");
const selectedPinsEl = document.querySelector("#selectedPins");
const clearSelectionButton = document.querySelector("#clearSelection");
const undoButton = document.querySelector("#undoButton");
const clearButton = document.querySelector("#clearButton");
const saveButton = document.querySelector("#saveButton");
const copyStateButton = document.querySelector("#copyStateButton");
const checkListEl = document.querySelector("#checkList");
const placedListEl = document.querySelector("#placedList");
const toastEl = document.querySelector("#toast");

const BOARD = {
  pad: 82,
  size: 556,
  inner: 500,
  pinRadius: 6,
};

const COLORS = [
  { name: "노랑", value: "#f3d36b" },
  { name: "빨강", value: "#bf1f22" },
  { name: "청록", value: "#78d6cd" },
  { name: "파랑", value: "#16778c" },
  { name: "초록", value: "#6f7f35" },
  { name: "흰색", value: "#ffffff" },
  { name: "주황", value: "#e0a13f" },
  { name: "보라", value: "#8255a3" },
  { name: "검정", value: "#151313" },
  { name: "분홍", value: "#e67d95" },
];

const rawPins = [
  [1, 1], [2, 1], [3, 1], [4, 1], [5, 1],
  [1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [6, 2],
  [1, 3], [2, 3], [4, 3], [5, 3], [6, 3],
  [2, 4], [3, 4], [4, 4], [5, 4], [6, 4],
  [1, 5], [2, 5], [3, 5], [4, 5],
  [2, 6], [3, 6], [5, 6],
];

const pins = rawPins.map(([col, row], index) => ({
  id: `P${index + 1}`,
  col,
  row,
  x: BOARD.pad + (col - 1) * 80,
  y: BOARD.pad + (row - 1) * 80,
}));

const pinByCoord = new Map(pins.map((pin) => [`${pin.col},${pin.row}`, pin]));
const pinById = new Map(pins.map((pin) => [pin.id, pin]));
const candidates = buildCandidates();

let currentColor = COLORS[0].value;
let placed = loadPlaced();
let selectedPinIds = [];
let hoverPin = null;
let hoverCandidate = null;
let toastTimer = 0;

setupPalette();
syncControls();
draw();

canvas.addEventListener("pointermove", (event) => {
  const point = eventPoint(event);
  hoverPin = nearestPin(point);
  hoverCandidate = showCandidatesEl.checked ? candidateAt(point) : null;
  canvas.style.cursor = hoverPin || hoverCandidate ? "pointer" : "default";
  draw();
});

canvas.addEventListener("pointerleave", () => {
  hoverPin = null;
  hoverCandidate = null;
  canvas.style.cursor = "default";
  draw();
});

canvas.addEventListener("click", (event) => {
  const point = eventPoint(event);
  const pin = nearestPin(point);

  if (pin) {
    toggleManualPin(pin.id);
    return;
  }

  const candidate = showCandidatesEl.checked ? candidateAt(point) : null;
  if (candidate) {
    addCandidate(candidate);
  }
});

[showCandidatesEl, strictPinsEl, showLabelsEl].forEach((control) => {
  control.addEventListener("change", () => {
    draw();
    renderChecks();
  });
});

clearSelectionButton.addEventListener("click", () => {
  selectedPinIds = [];
  syncControls();
  draw();
});

undoButton.addEventListener("click", () => {
  placed.pop();
  persist();
  syncControls();
  draw();
});

clearButton.addEventListener("click", () => {
  placed = [];
  selectedPinIds = [];
  persist();
  syncControls();
  draw();
});

saveButton.addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = "pin-square-board.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
});

copyStateButton.addEventListener("click", async () => {
  const state = placed.map((square) => square.pinIds.join("-")).join(" / ");
  try {
    await navigator.clipboard.writeText(state || "배치 없음");
    showToast("현재 배치를 클립보드에 복사했습니다.");
  } catch {
    showToast(state || "복사할 배치가 없습니다.");
  }
});

function buildCandidates() {
  const found = new Map();

  for (const a of pins) {
    for (const b of pins) {
      const dx = b.col - a.col;
      const dy = b.row - a.row;
      if (dx === 0 && dy === 0) continue;

      const c = pinByCoord.get(`${b.col - dy},${b.row + dx}`);
      const d = pinByCoord.get(`${a.col - dy},${a.row + dx}`);
      if (!c || !d) continue;

      const ids = [a.id, b.id, c.id, d.id];
      const key = [...ids].sort().join("|");
      if (found.has(key)) continue;

      const points = ids.map((id) => pinById.get(id));
      const area = polygonArea(points);
      if (area < 1800) continue;

      found.set(key, {
        id: key,
        pinIds: normalizeSquare(ids),
        area,
        side: Math.hypot(dx, dy),
      });
    }
  }

  return [...found.values()].sort((a, b) => a.area - b.area);
}

function normalizeSquare(ids) {
  const points = ids.map((id) => pinById.get(id));
  const cx = points.reduce((sum, pin) => sum + pin.x, 0) / points.length;
  const cy = points.reduce((sum, pin) => sum + pin.y, 0) / points.length;
  return points
    .map((pin) => ({
      id: pin.id,
      angle: Math.atan2(pin.y - cy, pin.x - cx),
    }))
    .sort((a, b) => a.angle - b.angle)
    .map((item) => item.id);
}

function addCandidate(candidate) {
  if (isAlreadyPlaced(candidate.pinIds)) {
    placed = placed.filter((square) => square.key !== squareKey(candidate.pinIds));
    showToast("정사각형을 제거했습니다.");
    finishChange();
    return;
  }

  const conflict = conflictPins(candidate.pinIds);
  if (strictPinsEl.checked && conflict.length > 0) {
    showToast(`이미 사용한 핀이 있습니다: ${conflict.join(", ")}`);
    return;
  }

  placed.push({
    key: squareKey(candidate.pinIds),
    pinIds: candidate.pinIds,
    color: currentColor,
  });
  finishChange();
}

function toggleManualPin(pinId) {
  if (selectedPinIds.includes(pinId)) {
    selectedPinIds = selectedPinIds.filter((id) => id !== pinId);
    finishChange(false);
    return;
  }

  selectedPinIds.push(pinId);
  if (selectedPinIds.length < 4) {
    finishChange(false);
    return;
  }

  const normalized = normalizeSquare(selectedPinIds);
  const candidate = candidates.find((item) => squareKey(item.pinIds) === squareKey(normalized));
  if (!candidate) {
    showToast("선택한 4개 핀은 정사각형이 아닙니다.");
    selectedPinIds = [];
    finishChange(false);
    return;
  }

  addCandidate(candidate);
  selectedPinIds = [];
  finishChange();
}

function finishChange(save = true) {
  if (save) persist();
  syncControls();
  draw();
}

function syncControls() {
  squareCountEl.textContent = String(placed.length);
  selectedPinsEl.textContent =
    selectedPinIds.length > 0 ? selectedPinIds.join(", ") : "선택된 핀 없음";
  renderChecks();
  renderPlacedList();
}

function setupPalette() {
  paletteEl.innerHTML = "";

  COLORS.forEach((color) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `swatch${color.value === currentColor ? " is-active" : ""}`;
    button.style.setProperty("--swatch", color.value);
    button.title = color.name;
    button.setAttribute("aria-label", `${color.name} 선 색상`);
    button.addEventListener("click", () => {
      currentColor = color.value;
      setupPalette();
    });
    paletteEl.appendChild(button);
  });
}

function renderChecks() {
  const duplicatePins = [...usedPinCounts().entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);

  const checks = [
    {
      ok: placed.length === 7,
      text: `정사각형 ${placed.length}개 배치됨. 목표는 7개입니다.`,
    },
    {
      ok: duplicatePins.length === 0,
      text:
        duplicatePins.length === 0
          ? "한 핀을 여러 정사각형이 공유하지 않습니다."
          : `공유된 핀: ${duplicatePins.join(", ")}`,
    },
    {
      ok: selectedPinIds.length === 0,
      text:
        selectedPinIds.length === 0
          ? `남은 후보 ${availableCandidates().length}개를 시도할 수 있습니다.`
          : `직접 선택 중: ${selectedPinIds.length}/4`,
    },
  ];

  checkListEl.innerHTML = "";
  checks.forEach((check) => {
    const li = document.createElement("li");
    li.className = check.ok ? "ok" : "warn";
    li.textContent = check.text;
    checkListEl.appendChild(li);
  });
}

function renderPlacedList() {
  placedListEl.innerHTML = "";

  if (placed.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "아직 배치한 정사각형이 없습니다.";
    placedListEl.appendChild(empty);
    return;
  }

  placed.forEach((square, index) => {
    const item = document.createElement("div");
    item.className = "placed-item";
    item.style.setProperty("--item-color", square.color);

    const swatch = document.createElement("span");
    const label = document.createElement("code");
    label.textContent = `${index + 1}. ${square.pinIds.join("-")}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "삭제";
    remove.addEventListener("click", () => {
      placed.splice(index, 1);
      finishChange();
    });

    item.append(swatch, label, remove);
    placedListEl.appendChild(item);
  });
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawBackground();
  drawCandidates();
  drawPlaced();
  drawManualSelection();
  drawPins();
}

function drawBackground() {
  const x = BOARD.pad - 40;
  const y = BOARD.pad - 40;
  const size = BOARD.size;

  ctx.save();
  ctx.shadowColor = "rgba(74, 48, 23, 0.28)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetX = 12;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = "#c9955c";
  ctx.fillRect(x, y, size, size);
  ctx.restore();

  const wood = ctx.createLinearGradient(x, y, x + size, y + size);
  wood.addColorStop(0, "#e2b878");
  wood.addColorStop(0.4, "#c98f56");
  wood.addColorStop(0.72, "#d5a266");
  wood.addColorStop(1, "#b87543");
  ctx.fillStyle = wood;
  ctx.fillRect(x, y, size, size);

  ctx.save();
  ctx.globalAlpha = 0.26;
  for (let i = 0; i < 16; i += 1) {
    const gx = x + 30 + i * 34;
    ctx.beginPath();
    ctx.moveTo(gx, y);
    for (let j = 0; j <= 18; j += 1) {
      const py = y + j * 34;
      const wave = Math.sin(j * 0.9 + i * 0.55) * 24;
      ctx.lineTo(gx + wave, py);
    }
    ctx.strokeStyle = i % 3 === 0 ? "#f6d69a" : "#9d673c";
    ctx.lineWidth = i % 3 === 0 ? 9 : 5;
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "#f8d99e";
  ctx.lineWidth = 8;
  ctx.strokeRect(x + 5, y + 5, size - 10, size - 10);
  ctx.strokeStyle = "#7d3e31";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x + 4, y + size - 4);
  ctx.lineTo(x + size - 4, y + size - 4);
  ctx.lineTo(x + size - 4, y + 4);
  ctx.stroke();
  ctx.restore();
}

function drawCandidates() {
  if (!showCandidatesEl.checked) return;

  const available = new Set(availableCandidates().map((candidate) => candidate.id));
  for (const candidate of candidates) {
    if (!available.has(candidate.id) && strictPinsEl.checked) continue;
    const matchesSelection =
      selectedPinIds.length > 0 && selectedPinIds.every((id) => candidate.pinIds.includes(id));
    const points = candidate.pinIds.map((id) => pinById.get(id));
    const hovered = hoverCandidate?.id === candidate.id;
    const already = isAlreadyPlaced(candidate.pinIds);
    if (!hovered && !already && selectedPinIds.length > 0 && !matchesSelection) continue;

    ctx.save();
    ctx.globalAlpha = hovered ? 0.78 : matchesSelection ? 0.28 : already ? 0.38 : 0.055;
    ctx.lineWidth = hovered ? 7 : matchesSelection ? 4 : 2;
    ctx.strokeStyle = hovered ? "#fff7b9" : already ? "#2a1913" : "#ffffff";
    drawPolygon(points, false);
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlaced() {
  for (const square of placed) {
    const points = square.pinIds.map((id) => pinById.get(id));
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(40, 22, 8, 0.26)";
    ctx.shadowBlur = 4;
    ctx.lineWidth = 7;
    ctx.strokeStyle = square.color;
    drawPolygon(points, false);
    ctx.stroke();
    ctx.restore();
  }
}

function drawManualSelection() {
  if (selectedPinIds.length === 0) return;

  const points = selectedPinIds.map((id) => pinById.get(id));
  ctx.save();
  ctx.lineWidth = 3;
  ctx.strokeStyle = currentColor;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();
  ctx.restore();
}

function drawPins() {
  const used = usedPinCounts();

  for (const pin of pins) {
    const isHover = hoverPin?.id === pin.id;
    const isSelected = selectedPinIds.includes(pin.id);
    const count = used.get(pin.id) || 0;

    ctx.save();
    ctx.beginPath();
    ctx.arc(pin.x, pin.y, isHover || isSelected ? 8 : BOARD.pinRadius, 0, Math.PI * 2);
    ctx.fillStyle = count > 1 ? "#e13d2e" : isSelected ? currentColor : "#f6ead9";
    ctx.strokeStyle = "#2f2722";
    ctx.lineWidth = isHover || isSelected ? 4 : 3;
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pin.x - 2, pin.y - 2, 2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
    ctx.fill();

    if (showLabelsEl.checked) {
      ctx.font = "700 13px system-ui, sans-serif";
      ctx.fillStyle = "#241a13";
      ctx.textAlign = "center";
      ctx.fillText(pin.id.replace("P", ""), pin.x, pin.y - 13);
    }
    ctx.restore();
  }
}

function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  };
}

function nearestPin(point) {
  let closest = null;
  let best = 15;
  for (const pin of pins) {
    const distance = Math.hypot(pin.x - point.x, pin.y - point.y);
    if (distance < best) {
      best = distance;
      closest = pin;
    }
  }
  return closest;
}

function candidateAt(point) {
  const possible = candidates
    .filter((candidate) => pointInPolygon(point, candidate.pinIds.map((id) => pinById.get(id))))
    .sort((a, b) => {
      const aPlaced = isAlreadyPlaced(a.pinIds) ? -1 : 0;
      const bPlaced = isAlreadyPlaced(b.pinIds) ? -1 : 0;
      return aPlaced - bPlaced || a.area - b.area;
    });
  return possible[0] || null;
}

function availableCandidates() {
  return candidates.filter((candidate) => {
    if (isAlreadyPlaced(candidate.pinIds)) return true;
    return conflictPins(candidate.pinIds).length === 0;
  });
}

function conflictPins(pinIds) {
  const used = usedPinCounts();
  return pinIds.filter((id) => used.has(id));
}

function usedPinCounts() {
  const counts = new Map();
  placed.forEach((square) => {
    square.pinIds.forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
  });
  return counts;
}

function isAlreadyPlaced(pinIds) {
  const key = squareKey(pinIds);
  return placed.some((square) => square.key === key);
}

function squareKey(pinIds) {
  return [...pinIds].sort().join("|");
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum / 2);
}

function drawPolygon(points, fill = false) {
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
  if (fill) ctx.fill();
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function persist() {
  localStorage.setItem("pin-square-state", JSON.stringify(placed));
}

function loadPlaced() {
  try {
    const saved = JSON.parse(localStorage.getItem("pin-square-state") || "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((square) => square.pinIds && square.color);
  } catch {
    return [];
  }
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add("is-visible");
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 1900);
}
