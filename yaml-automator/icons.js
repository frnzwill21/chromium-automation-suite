/**
 * Re:Play v5.5.1 — Bespoke Vector Icon System (Zero Emoji, 24x24 Geometric Grid)
 * Pure SVG DOM creation via createElementNS (100% MV3 CSP-safe, zero innerHTML,
 * crisp 1.8px rounded strokes inheriting currentColor across Dark & Light themes).
 */
(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Each icon entry is an array of [tag, attrs] primitives on a 24x24 viewBox
  const ICON_DEFS = {
    play:        [['polygon', { points: '6 4 20 12 6 20 6 4', fill: 'currentColor', stroke: 'none' }]],
    pause:       [['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor', stroke: 'none' }], ['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor', stroke: 'none' }]],
    stop:        [['rect', { x: '6', y: '6', width: '12', height: '12', rx: '2', fill: 'currentColor', stroke: 'none' }]],
    step:        [['polygon', { points: '5 5 15 12 5 19 5 5', fill: 'currentColor', stroke: 'none' }], ['line', { x1: '18', y1: '5', x2: '18', y2: '19' }]],
    record:      [['circle', { cx: '12', cy: '12', r: '6', fill: 'currentColor', stroke: 'none' }]],
    sun:         [['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41' }]],
    moon:        [['path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }]],
    sliders:     [['line', { x1: '4', y1: '21', x2: '4', y2: '14' }], ['line', { x1: '4', y1: '10', x2: '4', y2: '3' }], ['line', { x1: '12', y1: '21', x2: '12', y2: '12' }], ['line', { x1: '12', y1: '8', x2: '12', y2: '3' }], ['line', { x1: '20', y1: '21', x2: '20', y2: '16' }], ['line', { x1: '20', y1: '12', x2: '20', y2: '3' }], ['line', { x1: '2', y1: '14', x2: '6', y2: '14' }], ['line', { x1: '10', y1: '8', x2: '14', y2: '8' }], ['line', { x1: '18', y1: '16', x2: '22', y2: '16' }]],
    save:        [['path', { d: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z' }], ['polyline', { points: '17 21 17 13 7 13 7 21' }], ['polyline', { points: '7 3 7 8 15 8' }]],
    trash:       [['polyline', { points: '3 6 5 6 21 6' }], ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }], ['path', { d: 'M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }]],
    close:       [['line', { x1: '18', y1: '6', x2: '6', y2: '18' }], ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }]],
    undo:        [['path', { d: 'M3 7v6h6' }], ['path', { d: 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13' }]],
    redo:        [['path', { d: 'M21 7v6h-6' }], ['path', { d: 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13' }]],
    copy:        [['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }], ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]],
    chevronUp:   [['polyline', { points: '18 15 12 9 6 15' }]],
    chevronDown: [['polyline', { points: '6 9 12 15 18 9' }]],
    chevronRight:[['polyline', { points: '9 18 15 12 9 6' }]],
    crosshair:   [['circle', { cx: '12', cy: '12', r: '7' }], ['line', { x1: '22', y1: '12', x2: '18', y2: '12' }], ['line', { x1: '6', y1: '12', x2: '2', y2: '12' }], ['line', { x1: '12', y1: '6', x2: '12', y2: '2' }], ['line', { x1: '12', y1: '22', x2: '12', y2: '18' }]],
    target:      [['circle', { cx: '12', cy: '12', r: '9' }], ['circle', { cx: '12', cy: '12', r: '4' }], ['circle', { cx: '12', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }]],
    zap:         [['polygon', { points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' }]],
    code:        [['polyline', { points: '16 18 22 12 16 6' }], ['polyline', { points: '8 6 2 12 8 18' }]],
    arrowRight:  [['line', { x1: '5', y1: '12', x2: '19', y2: '12' }], ['polyline', { points: '12 5 19 12 12 19' }]],
    download:    [['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }], ['polyline', { points: '7 10 12 15 17 10' }], ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }]],
    skip:        [['circle', { cx: '12', cy: '12', r: '9' }], ['line', { x1: '5.6', y1: '5.6', x2: '18.4', y2: '18.4' }]],
    checkMark:   [['polyline', { points: '20 6 9 17 4 12' }]],

    // Action category icons
    nav:         [['circle', { cx: '12', cy: '12', r: '9' }], ['polygon', { points: '16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76' }]],
    reload:      [['polyline', { points: '23 4 23 10 17 10' }], ['path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }]],
    back:        [['line', { x1: '19', y1: '12', x2: '5', y2: '12' }], ['polyline', { points: '12 19 5 12 12 5' }]],
    click:       [['path', { d: 'M5 3l14 7-6 2-2 6-6-15z' }], ['line', { x1: '13', y1: '13', x2: '19', y2: '19' }]],
    type:        [['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2' }], ['line', { x1: '6', y1: '9', x2: '6.01', y2: '9' }], ['line', { x1: '10', y1: '9', x2: '10.01', y2: '9' }], ['line', { x1: '14', y1: '9', x2: '14.01', y2: '9' }], ['line', { x1: '18', y1: '9', x2: '18.01', y2: '9' }], ['line', { x1: '7', y1: '15', x2: '17', y2: '15' }]],
    clear:       [['path', { d: 'M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z' }], ['line', { x1: '18', y1: '9', x2: '12', y2: '15' }], ['line', { x1: '12', y1: '9', x2: '18', y2: '15' }]],
    select:      [['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }], ['polyline', { points: '9 10 12 13 15 10' }]],
    check:       [['polyline', { points: '9 11 12 14 22 4' }], ['path', { d: 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11' }]],
    uncheck:     [['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }]],
    scroll:      [['polyline', { points: '8 7 12 3 16 7' }], ['polyline', { points: '8 17 12 21 16 17' }], ['line', { x1: '12', y1: '3', x2: '12', y2: '21' }]],
    drag:        [['polyline', { points: '5 9 2 12 5 15' }], ['polyline', { points: '9 5 12 2 15 5' }], ['polyline', { points: '15 19 12 22 9 19' }], ['polyline', { points: '19 9 22 12 19 15' }], ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }], ['line', { x1: '12', y1: '2', x2: '12', y2: '22' }]],
    key:         [['polyline', { points: '9 10 4 15 9 20' }], ['path', { d: 'M20 4v7a4 4 0 0 1-4 4H4' }]],
    clock:       [['circle', { cx: '12', cy: '12', r: '9' }], ['polyline', { points: '12 7 12 12 15 14' }]],
    hourglass:   [['path', { d: 'M6 2h12M6 22h12M7 2v5l5 5-5 5v5M17 2v5l-5 5 5 5v5' }]],
    eye:         [['path', { d: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z' }], ['circle', { cx: '12', cy: '12', r: '3' }]],
    eyeOff:      [['path', { d: 'M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94' }], ['path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 5c7 0 11 7 11 7a21.75 21.75 0 0 1-3.16 4.19' }], ['line', { x1: '1', y1: '1', x2: '23', y2: '23' }]],
    activity:    [['polyline', { points: '22 12 18 12 15 21 9 3 6 12 2 12' }]],
    hand:        [['path', { d: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8' }], ['path', { d: 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.7-2.4L3.4 16a2 2 0 0 1 2.8-2.8L8 15' }]],
    layers:      [['polygon', { points: '12 2 2 7 12 12 22 7 12 2' }], ['polyline', { points: '2 17 12 22 22 17' }], ['polyline', { points: '2 12 12 17 22 12' }]],
    repeat:      [['polyline', { points: '17 1 21 5 17 9' }], ['path', { d: 'M3 11V9a4 4 0 0 1 4-4h14' }], ['polyline', { points: '7 23 3 19 7 15' }], ['path', { d: 'M21 13v2a4 4 0 0 1-4 4H3' }]],
    infinity:    [['path', { d: 'M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z' }]],
    list:        [['line', { x1: '8', y1: '6', x2: '21', y2: '6' }], ['line', { x1: '8', y1: '12', x2: '21', y2: '12' }], ['line', { x1: '8', y1: '18', x2: '21', y2: '18' }], ['circle', { cx: '4', cy: '6', r: '1', fill: 'currentColor', stroke: 'none' }], ['circle', { cx: '4', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }], ['circle', { cx: '4', cy: '18', r: '1', fill: 'currentColor', stroke: 'none' }]],
    gitBranch:   [['line', { x1: '6', y1: '3', x2: '6', y2: '15' }], ['circle', { cx: '18', cy: '6', r: '3' }], ['circle', { cx: '6', cy: '18', r: '3' }], ['path', { d: 'M18 9a9 9 0 0 1-9 9' }]],
    variable:    [['path', { d: 'M8 4H6a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2' }], ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2' }]],
    checkCircle: [['path', { d: 'M22 11.08V12a10 10 0 1 1-5.93-9.14' }], ['polyline', { points: '22 4 12 14.01 9 11.01' }]],
    sparkles:    [['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z' }]],
    a11y:        [['circle', { cx: '12', cy: '5', r: '2' }], ['path', { d: 'M5 9h14M12 9v5l-3 6M12 14l3 6' }]],
    keyboard:    [['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2' }], ['path', { d: 'M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10' }]]
  };

  function createIcon(name, size = 13, className = 'rp-svg-icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (className) svg.setAttribute('class', className);

    const prims = ICON_DEFS[name] || ICON_DEFS.click;
    for (const [tag, attrs] of prims) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, v);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  root.RePlayIcons = { createIcon, ICON_DEFS };
})(typeof self !== 'undefined' ? self : window);
