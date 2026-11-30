"use strict";

function readLocalRecord(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeLocalRecord(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function createBatchHistory(currentBatch) {
  const key = "shared-crop-storage-history-v1";
  const form = document.getElementById("batch-history-form");
  const name = document.getElementById("saved-batch-name");
  const select = document.getElementById("saved-batch-select");
  const detail = document.getElementById("saved-batch-detail");
  const empty = document.getElementById("saved-batch-empty");
  const caption = document.getElementById("saved-batch-caption");
  const historyStatus = document.getElementById("batch-history-status");
  const exportButton = document.getElementById("export-saved-batch");
  const chart = createStorageChart(document.getElementById("saved-batch-chart"), document.getElementById("saved-batch-sample"));
  const recorded = readLocalRecord(key, []);
  let batches = Array.isArray(recorded) ? recorded.filter(record =>
    record && typeof record.name === "string" && Number.isFinite(new Date(record.savedAt).getTime())
    && Object.hasOwn(cropGuidance, record.crop) && Array.isArray(record.points) && record.points.length
    && record.points.every(point => point && ["h", "air", "pulp", "rh", "quality"].every(field => Number.isFinite(point[field])))
    && Array.isArray(record.fastForwards)
    && record.fastForwards.every(range => range && Number.isFinite(range.start) && Number.isFinite(range.end))) : [];
  const formatTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const formatValue = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

  function showBatch() {
    const record = batches[Number(select.value)];
    detail.hidden = !record;
    empty.hidden = Boolean(record);
    if (!record) return;
    const last = record.points.at(-1);
    caption.textContent = cropGuidance[record.crop].name + " · " + formatTime.format(new Date(record.savedAt))
      + " · " + formatValue.format(last.h) + " h since harvest · " + formatValue.format(last.quality) + "/100 quality";
    document.getElementById("saved-batch-fast-forward-key").hidden = record.fastForwards.length === 0;
    chart(record.points, record.fastForwards, record.crop);
  }

  function listBatches() {
    select.replaceChildren();
    for (const [index, record] of batches.entries()) {
      select.append(new Option(record.name + " · " + formatTime.format(new Date(record.savedAt)), String(index)));
    }
    showBatch();
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const { crop, points, fastForwards } = currentBatch();
    const label = name.value.trim() || cropGuidance[crop].name + " batch";
    batches = [{
      crop, name: label, savedAt: Date.now(), points: points.slice(), fastForwards: fastForwards.slice(),
    }, ...batches];
    const saved = writeLocalRecord(key, batches);
    historyStatus.textContent = saved ? "Saved " + label + "." : "Saved for this session. Download the CSV to keep a copy.";
    name.value = "";
    listBatches();
  });

  select.addEventListener("change", showBatch);
  exportButton.addEventListener("click", () => {
    const record = batches[Number(select.value)];
    if (!record) return;
    const rows = record.points.map(({ h, air, pulp, rh, quality }) => [
      h.toFixed(2), air.toFixed(2), pulp.toFixed(2), rh.toFixed(2), quality.toFixed(2),
      record.fastForwards.some(({ start, end }) => h > start && h <= end),
    ].join(","));
    const csv = ["hours_since_harvest,modeled_air_c,modeled_pulp_c,modeled_rh_percent,quality_index,fast_forwarded", ...rows].join("\r\n");
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.href = url;
    link.download = record.crop + "-batch-" + new Date(record.savedAt).toISOString().slice(0, 10) + ".csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  listBatches();
}

function createMarketPricePanel() {
  const key = "shared-crop-storage-mandi-quotes-v1";
  const form = document.getElementById("market-price-form");
  const crop = document.getElementById("market-crop");
  const market = document.getElementById("market-name");
  const date = document.getElementById("market-date");
  const price = document.getElementById("market-price");
  const unit = document.getElementById("market-unit");
  const weight = document.getElementById("market-weight");
  const rate = document.getElementById("market-rate");
  const total = document.getElementById("market-total");
  const quoteStatus = document.getElementById("market-save-status");
  const saved = readLocalRecord(key, {});
  const quotes = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const money = new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  });
  const today = new Date();
  const todayString = [
    today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0"),
  ].join("-");
  date.max = todayString;

  function estimate() {
    const amount = price.valueAsNumber;
    const quantity = weight.valueAsNumber;
    const perKg = unit.value === "quintal" ? amount / 100 : amount;
    const validPrice = price.validity.valid && Number.isFinite(amount);
    rate.textContent = validPrice ? money.format(perKg) + " / kg" : "—";
    total.value = validPrice && weight.validity.valid && Number.isFinite(quantity) ? money.format(perKg * quantity) : "—";
  }

  function showQuote() {
    const quote = quotes[crop.value];
    market.value = quote?.market ?? "";
    date.value = quote?.date ?? todayString;
    price.value = quote?.price ?? "";
    unit.value = quote?.unit === "kg" ? "kg" : "quintal";
    weight.value = quote?.weight ?? "";
    quoteStatus.textContent = quote ? "Saved quote for " + cropGuidance[crop.value].name.toLowerCase() + "." : "";
    estimate();
  }

  form.addEventListener("input", event => {
    if (event.target === crop) return;
    quoteStatus.textContent = "";
    estimate();
  });
  crop.addEventListener("change", showQuote);
  form.addEventListener("submit", event => {
    event.preventDefault();
    quotes[crop.value] = {
      market: market.value.trim(), date: date.value, price: price.valueAsNumber,
      unit: unit.value, weight: weight.valueAsNumber || null,
    };
    quoteStatus.textContent = writeLocalRecord(key, quotes) ? "Quote saved on this device." : "Quote saved for this session.";
  });
  showQuote();
}
