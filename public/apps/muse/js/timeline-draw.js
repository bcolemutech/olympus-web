(function () {
  'use strict';

  // The timeline drawn on a canvas (planning/the-muse.md §3 TV2, EV2, EV3,
  // EV7, D14, D15; M-303 / #924). Each frame is drawn whole from the layout
  // (./timeline-view.js), which doesn't change with the zoom, so panning and
  // zooming cost one pass over the items: a canvas draws 2,000 of them well
  // inside a frame, where as many elements in the page would not.
  //
  // paint(ctx, frame) draws one frame and gives back what it drew, for
  // picking: { hits: [{ item, x1, y1, x2, y2, label }], minSignificance }.
  //   frame: { width, height (CSS pixels), t0, span (years across), scale,
  //            items, lanes (the layout's), scrollY, picked (an item's uid),
  //            ghost ({ t, laneAt }: where a new event would go) }

  var Muse = window.Muse;
  var TV = Muse.timelineView;
  var S = TV.SIZE;

  var FONT = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
  var SMALL = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
  var HEAD = '600 10px system-ui, -apple-system, "Segoe UI", sans-serif';
  var COLOR = {
    background: '#0f1522',
    band: 'rgba(255, 255, 255, 0.025)',
    bandAlt: 'rgba(255, 255, 255, 0.05)',
    axis: '#141c2c',
    grid: 'rgba(255, 255, 255, 0.06)',
    gridMajor: 'rgba(255, 255, 255, 0.14)',
    era: 'rgba(209, 196, 233, 0.55)',
    laneName: '#90a4ae',
    text: '#e3e6ee',
    muted: '#90a4ae',
    epoch: 'rgba(179, 157, 219, 0.5)',
    epochEdge: '#b39ddb',
    epochThin: 'rgba(179, 157, 219, 0.4)',
    life: '#80cbc4',
    event: '#ffcc80',
    field: '#80cbc4',
    picked: '#ffffff',
    ghost: '#ffcc80',
  };

  // The width of an item's label, measured once.
  function labelWidth(ctx, item) {
    if (item._w === undefined) item._w = ctx.measureText(item.label).width;
    return item._w;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Text clipped to [left, right].
  function clippedText(ctx, text, x, y, left, right) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, y - 14, Math.max(0, right - left), 20);
    ctx.clip();
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function paint(ctx, frame) {
    var width = frame.width;
    var height = frame.height;
    var t0 = frame.t0;
    var t1 = t0 + frame.span;
    var ppy = width / frame.span;
    var minSig = TV.minSignificance(frame.span);
    var lanes = frame.lanes;
    var hits = [];
    var X = function (t) {
      return (t - t0) * ppy;
    };
    var top = S.axis - frame.scrollY; // where the lanes start

    ctx.fillStyle = COLOR.background;
    ctx.fillRect(0, 0, width, height);

    // ── Lanes: a band each, its name at the left ──
    lanes.forEach(function (lane, i) {
      var y = top + lane.top;
      if (y > height || y + lane.height < S.axis) return;
      ctx.fillStyle = i % 2 ? COLOR.bandAlt : COLOR.band;
      ctx.fillRect(0, y, width, lane.height);
    });

    // ── Grid: the axis's ticks down through the lanes ──
    var axis = TV.ticks(frame.scale, t0, t1, width);
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLOR.grid;
    ctx.beginPath();
    axis.minor.forEach(function (tick) {
      var x = Math.round(X(tick.t)) + 0.5;
      ctx.moveTo(x, S.axis);
      ctx.lineTo(x, height);
    });
    ctx.stroke();
    ctx.strokeStyle = COLOR.gridMajor;
    ctx.beginPath();
    axis.major.forEach(function (tick) {
      if (!isFinite(tick.t) || tick.t < t0) return;
      var x = Math.round(X(tick.t)) + 0.5;
      ctx.moveTo(x, S.axis - 18);
      ctx.lineTo(x, height);
    });
    ctx.stroke();
    ctx.strokeStyle = COLOR.era;
    ctx.lineWidth = 2;
    ctx.beginPath();
    axis.eras.forEach(function (tick) {
      var x = Math.round(X(tick.t));
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    });
    ctx.stroke();
    ctx.lineWidth = 1;

    // ── Bars: epochs and lives ──
    var labels = [];
    var marks = []; // the points drawn, which no other's label may cover
    var picked = null;
    ctx.font = FONT;
    ctx.textBaseline = 'alphabetic';
    frame.items.forEach(function (item) {
      if (item.laneAt === -1) return;
      var x1 = X(item.start);
      var x2 = isFinite(item.end) ? X(item.end) : width + 20;
      if (x2 < -4 || x1 > width + 4) return;
      var lane = lanes[item.laneAt];
      var vx1 = Math.max(x1, -4);
      var vx2 = Math.min(x2, width + 4);
      if (item.bar) {
        var rowY = top + lane.top + S.laneHead + item.row * S.bar;
        if (rowY > height || rowY + S.bar < S.axis) return;
        var thin = item.significance < minSig;
        if (item.bar === 'life' && thin) return;
        ctx.globalAlpha = item.circa ? 0.5 : 1;
        var h = thin || item.bar === 'life' ? S.thin : S.barFill;
        var y = item.bar === 'life' ? rowY + 1 : rowY + (S.barFill - h) / 2;
        var w = Math.max(2, vx2 - vx1);
        roundRect(ctx, vx1, y, w, h, Math.min(4, h / 2));
        ctx.fillStyle = item.bar === 'life' ? COLOR.life : thin ? COLOR.epochThin : COLOR.epoch;
        ctx.fill();
        if (item.bar === 'epoch' && !thin) {
          ctx.strokeStyle = COLOR.epochEdge;
          if (item.circa) ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        var hit = {
          item: item,
          x1: vx1,
          y1: rowY,
          x2: vx1 + w,
          y2: rowY + S.bar - 2,
          label: null,
          thin: thin,
        };
        // Its name inside it, from where it shows; a life's under its line.
        var inner = Math.min(vx2, width) - Math.max(vx1, 0);
        if (!thin && inner >= 36) {
          ctx.fillStyle = item.bar === 'life' ? COLOR.muted : COLOR.text;
          ctx.font = item.bar === 'life' ? SMALL : FONT;
          var tx = Math.max(vx1, 0) + 6;
          var ty = item.bar === 'life' ? rowY + S.thin + 12 : rowY + 12;
          clippedText(ctx, item.label, tx, ty, tx, Math.min(vx2, width) - 4);
          ctx.font = FONT;
          hit.label = { x: tx, w: Math.min(labelWidth(ctx, item), inner - 10) };
        }
        ctx.globalAlpha = 1;
        hits.push(hit);
        if (item.uid === frame.picked) picked = hit;
      }
    });

    // ── Points: events and marked dates, and short ranges zoomed in on ──
    frame.items.forEach(function (item) {
      if (item.laneAt === -1 || item.bar || item.significance < minSig) return;
      var x1 = X(item.start);
      var x2 = X(item.end);
      if (x2 < -10 || x1 > width + 10) return;
      var lane = lanes[item.laneAt];
      var cy = top + lane.top + lane.pointsAt;
      if (cy - S.points / 2 > height || cy + S.points / 2 < S.axis) return;
      var color = item.key ? COLOR.field : COLOR.event;
      ctx.globalAlpha = item.circa ? 0.5 : 1;
      var hit;
      var lx;
      if (item.range && x2 - x1 >= 10) {
        // A range wide enough to see: a bar (EV2).
        var vx1 = Math.max(x1, -4);
        var vx2 = Math.min(x2, width + 4);
        roundRect(ctx, vx1, cy - 5, vx2 - vx1, 10, 4);
        ctx.fillStyle = color;
        ctx.fill();
        hit = { item: item, x1: vx1, y1: cy - 8, x2: vx2, y2: cy + 8, label: null };
        var fits = labelWidth(ctx, item) + 12 <= Math.min(vx2, width) - Math.max(vx1, 0);
        lx = fits ? Math.max(vx1, 0) + 6 : vx2 + 6;
      } else {
        var r = 2.5 + item.significance * 0.7;
        ctx.beginPath();
        ctx.arc(x1, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        hit = { item: item, x1: x1 - r, y1: cy - r, x2: x1 + r, y2: cy + r, label: null };
        lx = x1 + r + 4;
      }
      ctx.globalAlpha = 1;
      hits.push(hit);
      if (item.uid === frame.picked) picked = hit;
      marks.push({ x: hit.x1, w: hit.x2 - hit.x1, row: item.laneAt, owner: item.uid });
      labels.push({
        owner: item.uid,
        x: lx,
        w: labelWidth(ctx, item),
        row: item.laneAt,
        priority: item.significance * 10 + (item.uid === frame.picked ? 1000 : 0),
        y: cy,
        hit: hit,
      });
    });

    // Their labels, kept from overlapping: the less significant go first.
    ctx.fillStyle = COLOR.text;
    TV.placeLabels(labels, 6, marks).forEach(function (label) {
      if (label.x > width || label.x + label.w < 0) return;
      ctx.globalAlpha = label.hit.item.circa ? 0.6 : 1;
      ctx.fillText(label.hit.item.label, label.x, label.y + 4);
      label.hit.label = { x: label.x, w: label.w };
    });
    ctx.globalAlpha = 1;

    // ── The picked item, ringed; where a new event would go ──
    if (picked) {
      ctx.strokeStyle = COLOR.picked;
      ctx.lineWidth = 2;
      roundRect(
        ctx,
        picked.x1 - 3,
        picked.y1 - 3,
        picked.x2 - picked.x1 + 6,
        picked.y2 - picked.y1 + 6,
        6
      );
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    if (frame.ghost && lanes[frame.ghost.laneAt]) {
      var gl = lanes[frame.ghost.laneAt];
      var gx = X(frame.ghost.t);
      var gy = top + gl.top + gl.pointsAt;
      ctx.strokeStyle = COLOR.ghost;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(gx, gy, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // ── Lane names, over what is drawn under them ──
    ctx.font = HEAD;
    lanes.forEach(function (lane) {
      var y = top + lane.top;
      if (y > height || y + lane.height < S.axis) return;
      var name = lane.name.toUpperCase();
      var w = ctx.measureText(name).width;
      ctx.fillStyle = 'rgba(15, 21, 34, 0.75)';
      ctx.fillRect(4, y + 3, w + 10, 14);
      ctx.fillStyle = COLOR.laneName;
      ctx.fillText(name, 9, y + 14);
    });

    // ── The axis, over the lanes as they scroll under it ──
    ctx.fillStyle = COLOR.axis;
    ctx.fillRect(0, 0, width, S.axis);
    ctx.strokeStyle = COLOR.gridMajor;
    ctx.beginPath();
    ctx.moveTo(0, S.axis - 0.5);
    ctx.lineTo(width, S.axis - 0.5);
    ctx.stroke();

    // Minor ticks and their labels, the less important dropped when crowded.
    ctx.font = SMALL;
    ctx.strokeStyle = COLOR.gridMajor;
    ctx.beginPath();
    var minorLabels = axis.minor.map(function (tick) {
      var x = Math.round(X(tick.t)) + 0.5;
      ctx.moveTo(x, S.axis - 8);
      ctx.lineTo(x, S.axis);
      return {
        x: x + 3,
        w: ctx.measureText(tick.label).width,
        row: 0,
        priority: tick.priority,
        tick: tick,
      };
    });
    ctx.stroke();
    ctx.fillStyle = COLOR.muted;
    TV.placeLabels(minorLabels, 4).forEach(function (label) {
      ctx.fillText(label.tick.label, label.x, S.axis - 12);
    });

    // Major labels: the one the view starts in stays at the left edge,
    // until the next pushes it off.
    ctx.font = FONT;
    ctx.fillStyle = COLOR.text;
    var majors = axis.major
      .map(function (tick) {
        return {
          tick: tick,
          x: isFinite(tick.t) ? X(tick.t) + 4 : 4,
          w: ctx.measureText(tick.label).width,
        };
      })
      .filter(function (m) {
        return m.x <= width;
      });
    var majorLabels = [];
    majors.forEach(function (m, i) {
      var x = Math.max(m.x, 6);
      var next = majors[i + 1];
      if (next && x + m.w + 12 > next.x) x = Math.min(x, next.x - m.w - 12);
      if (x + m.w < 0) return;
      majorLabels.push({
        x: x,
        w: m.w,
        row: 0,
        priority: m.tick.priority + (i ? 0 : 0.5),
        tick: m.tick,
      });
    });
    TV.placeLabels(majorLabels, 8).forEach(function (label) {
      ctx.fillText(label.tick.label, label.x, 17);
    });

    return { hits: hits, minSignificance: minSig, level: axis.level };
  }

  // The item at a point (CSS pixels), the last drawn first: points over
  // bars. A label shown counts as its item.
  function hitAt(hits, x, y) {
    for (var i = hits.length - 1; i >= 0; i--) {
      var h = hits[i];
      var slop = 4;
      if (y >= h.y1 - slop && y <= h.y2 + slop) {
        if (x >= h.x1 - slop && x <= h.x2 + slop) return h.item;
        if (h.label && x >= h.label.x - 2 && x <= h.label.x + h.label.w + 2) return h.item;
      }
    }
    return null;
  }

  Muse.timelineDraw = { paint: paint, hitAt: hitAt, COLOR: COLOR };
})();
