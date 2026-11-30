"use strict";

function createStorageChart(canvas, sample = document.getElementById("chart-sample")) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  let points = [];
  let ranges = [];
  let crop = "tomato";
  let inspectedHour = null;
  let visible = true;
  const chartMargins = { left: 38, right: 14 };
  const seriesColours = { air: "#326e68", pulp: "#a85929", rh: "#356b9b", quality: "#52712c" };

  const rangeLabel = ([low, high]) => low === high ? String(low) : low + "–" + high;
  const formatted = value => Number(value.toFixed(1));

  function nearestIndex(hour) {
    const index = points.findIndex(point => point.h >= hour);
    if (index < 0) return points.length - 1;
    if (index === 0) return 0;
    return hour - points[index - 1].h < points[index].h - hour ? index - 1 : index;
  }

  function inspect(hour) {
    if (hour === inspectedHour) return;
    inspectedHour = hour;
    draw();
  }

  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!visible || !width || !height || !points.length) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const left = chartMargins.left, right = width - chartMargins.right;
    const rowHeight = (height - 28) / 3;
    const firstHour = points[0].h;
    const lastHour = points.at(-1).h;
    const duration = lastHour - firstHour || 1;
    const temperatureValues = points.flatMap(point => [point.air, point.pulp]);
    const bottomTemperature = Math.floor((Math.min(...temperatureValues) - 1) / 5) * 5;
    const topTemperature = Math.ceil((Math.max(...temperatureValues) + 1) / 5) * 5;
    const x = h => left + (h - firstHour) / duration * (right - left);
    const inspected = inspectedHour === null ? null : points[nearestIndex(inspectedHour)];
    sample.hidden = !inspected;
    if (inspected) {
      const text = formatted(inspected.h) + " h · Air " + formatted(inspected.air) + " °C · Pulp "
        + formatted(inspected.pulp) + " °C · RH " + formatted(inspected.rh) + "% · Quality " + formatted(inspected.quality) + "/100";
      if (sample.textContent !== text) sample.textContent = text;
    }
    const profile = typeof cropGuidance === "undefined" ? null : cropGuidance[crop];
    const targetTemperature = profile?.temperature;
    const targetHumidity = profile?.humidity;

    for (const range of ranges) {
      const start = x(range.start), end = x(range.end);
      const top = 19, bottom = 3 * rowHeight - 7;
      ctx.fillStyle = "rgba(95, 127, 115, 0.12)";
      ctx.fillRect(start, top, end - start, bottom - top);
      ctx.strokeStyle = "rgba(95, 127, 115, 0.5)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (const edge of [start, end]) {
        ctx.moveTo(edge, top);
        ctx.lineTo(edge, bottom);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const plots = [
      {
        min: bottomTemperature, max: topTemperature,
        label: "Air °C / pulp °C" + (targetTemperature ? " · target " + rangeLabel(targetTemperature) : ""),
        bands: targetTemperature ? [targetTemperature] : [],
        series: { air: seriesColours.air, pulp: seriesColours.pulp },
      },
      {
        min: 0, max: 100,
        label: "Relative humidity %" + (targetHumidity ? " · target " + rangeLabel(targetHumidity) + "%" : ""),
        bands: targetHumidity ? [targetHumidity] : [],
        series: { rh: seriesColours.rh },
      },
      { min: 0, max: 100, label: "Quality / 100", bands: [], threshold: 30, series: { quality: seriesColours.quality } },
    ];

    ctx.font = "12px system-ui";
    for (const [index, plot] of plots.entries()) {
      const top = index * rowHeight + 19;
      const bottom = (index + 1) * rowHeight - 7;
      const y = value => bottom - (value - plot.min) / (plot.max - plot.min) * (bottom - top);

      for (const [low, high] of plot.bands) {
        const start = Math.max(plot.min, Math.min(low, high));
        const end = Math.min(plot.max, Math.max(low, high));
        if (end < start) continue;
        if (end - start < 1e-9) {
          ctx.strokeStyle = "rgba(70, 140, 95, 0.5)";
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(left, y(start));
          ctx.lineTo(right, y(start));
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = "rgba(96, 170, 120, 0.11)";
          ctx.fillRect(left, y(end), right - left, y(start) - y(end));
          if (y(start) - y(end) > 7) {
            ctx.strokeStyle = "rgba(70, 140, 95, 0.4)";
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            for (const edge of [start, end]) {
              ctx.moveTo(left, y(edge));
              ctx.lineTo(right, y(edge));
            }
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }

      if (plot.threshold !== undefined) {
        ctx.strokeStyle = "rgba(179, 74, 58, 0.55)";
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(left, y(plot.threshold));
        ctx.lineTo(right, y(plot.threshold));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#9c4436";
        ctx.font = "10px system-ui";
        ctx.fillText(String(plot.threshold), right - ctx.measureText(String(plot.threshold)).width, y(plot.threshold) - 3);
        ctx.font = "12px system-ui";
      }

      ctx.fillStyle = "#374638";
      ctx.fillText(plot.label, left, top - 5, right - left - (index === 0 ? 76 : 0));
      for (const value of [plot.max, (plot.min + plot.max) / 2, plot.min]) {
        ctx.strokeStyle = "#dde4d9";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, y(value));
        ctx.lineTo(right, y(value));
        ctx.stroke();
        ctx.fillStyle = "#526054";
        ctx.fillText(value.toFixed(value % 1 === 0 ? 0 : 1), 3, y(value) + 4);
      }
      for (const [key, colour] of Object.entries(plot.series)) {
        ctx.beginPath();
        ctx.strokeStyle = colour;
        ctx.lineWidth = 2;
        for (const [i, point] of points.entries()) {
          if (i === 0) ctx.moveTo(x(point.h), y(point[key]));
          else ctx.lineTo(x(point.h), y(point[key]));
        }
        ctx.stroke();
        const marker = inspected ?? points.at(-1);
        ctx.beginPath();
        ctx.arc(x(marker.h), y(marker[key]), inspected ? 4 : 2.8, 0, 2 * Math.PI);
        ctx.fillStyle = colour;
        ctx.fill();
        if (inspected) {
          ctx.strokeStyle = "#fcfcf7";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    ctx.fillStyle = "rgba(96, 170, 120, 0.2)";
    ctx.fillRect(right - 66, 5, 10, 10);
    ctx.strokeStyle = "rgba(70, 140, 95, 0.55)";
    ctx.lineWidth = 1;
    ctx.strokeRect(right - 66, 5, 10, 10);
    ctx.fillStyle = "#526054";
    ctx.font = "11px system-ui";
    ctx.fillText("target", right - 52, 14);

    const steps = [0.5, 1, 2, 3, 6, 12, 24, 48, 72, 168, 336];
    const step = steps.find(candidate => duration / candidate <= 6) ?? 336;
    ctx.font = "10px system-ui";
    for (let tick = Math.ceil((firstHour + step * 0.001) / step) * step; tick < lastHour - step * 0.001; tick += step) {
      const tickX = x(tick);
      ctx.strokeStyle = "rgba(83, 112, 97, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tickX, 19);
      ctx.lineTo(tickX, 3 * rowHeight - 7);
      ctx.stroke();
      if (tickX > left + 44 && tickX < right - 44) {
        ctx.fillStyle = "#526054";
        const label = Number(tick.toFixed(1)) + " h";
        ctx.fillText(label, tickX - ctx.measureText(label).width / 2, height - 6);
      }
    }

    ctx.font = "12px system-ui";
    ctx.fillStyle = "#526054";
    const startLabel = firstHour.toFixed(1) + " h";
    const endLabel = lastHour.toFixed(1) + " h";
    ctx.fillText(startLabel, left, height - 6);
    const label = points.length === 1 ? "History starts here"
      : startLabel === endLabel ? "Less than 0.1 h recorded" : endLabel;
    ctx.fillText(label, right - ctx.measureText(label).width, height - 6);

    if (inspected) {
      const cursorX = x(inspected.h);
      ctx.beginPath();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = "#4763529c";
      ctx.lineWidth = 1;
      ctx.moveTo(cursorX, 19);
      ctx.lineTo(cursorX, 3 * rowHeight - 7);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function inspectPointer(event) {
    if (!points.length) return;
    const bounds = canvas.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left - chartMargins.left) / (bounds.width - chartMargins.left - chartMargins.right);
    const start = points[0].h, end = points.at(-1).h;
    inspect(points[nearestIndex(start + fraction * (end - start))].h);
  }

  canvas.addEventListener("pointermove", event => { if (event.pointerType === "mouse") inspectPointer(event); });
  canvas.addEventListener("pointerup", inspectPointer);
  canvas.addEventListener("pointerleave", event => { if (event.pointerType === "mouse") inspect(null); });
  canvas.addEventListener("keydown", event => {
    if (!points.length) return;
    const last = points.length - 1;
    const index = inspectedHour === null ? last : nearestIndex(inspectedHour);
    const hourByKey = {
      ArrowLeft: points[Math.max(0, index - 1)].h,
      ArrowRight: points[Math.min(last, index + 1)].h,
      Home: points[0].h,
      End: points[last].h,
      Escape: null,
    };
    if (!Object.hasOwn(hourByKey, event.key)) return;
    event.preventDefault();
    inspect(hourByKey[event.key]);
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(draw).observe(canvas);
  else window.addEventListener("resize", draw);
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) draw();
    }, { rootMargin: "140px" });
    observer.observe(canvas);
  }
  return (history, fastForwards, nextCrop = "tomato") => {
    if (nextCrop !== crop || history[0] !== points[0] || history.at(-1)?.h < points.at(-1)?.h) {
      inspectedHour = null;
      sample.hidden = true;
    }
    points = history;
    ranges = fastForwards;
    crop = nextCrop;
    draw();
  };
}
