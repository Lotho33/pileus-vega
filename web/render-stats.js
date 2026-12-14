// Profiling builds only (build-tizen-web.mjs --profile loads this from
// index.html, before app.js, so React finds the hook when it starts):
// which components re-render and what they cost, read from the TV with
//   node scripts/tv-cdp.mjs eval '__renderStats()'   (__renderStats(true) also resets)
// React's profiling build fills selfBaseDuration per fiber; this minimal
// DevTools hook sees every commit. Plain ES5: runs before any polyfill.
(function () {
  // React's profiling build calls performance.measure(name, {start, end})
  // (User Timing 3); Chrome 56 throws on it. Its timings don't need it.
  ['mark', 'measure'].forEach(function (m) {
    var orig = performance[m];
    performance[m] = function () {
      try {
        return orig && orig.apply(performance, arguments);
      } catch (e) {
        return undefined;
      }
    };
  });
  var stats = {};
  var owners = {};
  var commits = 0;
  // Building blocks (RNW + our shims): a View's cost is charged to the
  // nearest app component above it.
  var BASIC = /^(View|Text|Image|GapView|TVView|Pressable|GapPressable|TVPressable|ClampText|LightImage|ScrollView|FlatList|VirtualizedList.*|CellRenderer|LocaleProvider|TVFocusGuideView|ImageBackground|Animated.*|AnimatedComponent.*)$/;
  function ownerOf(f) {
    var p = f.return;
    while (p) {
      var n = nameOf(p);
      if (n && !BASIC.test(n)) return n;
      p = p.return;
    }
    return '?';
  }
  function nameOf(f) {
    var t = f.type;
    if (!t || typeof t === 'string') return null;
    return t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) ||
      (t.type && (t.type.displayName || t.type.name)) || null;
  }
  // A fiber took part in this commit iff its begin work started after the
  // previous commit: React's profiling build stamps actualStartTime then.
  // Untouched subtrees keep old stamps, and nothing under them rendered.
  // (Comparing props with the alternate counted those stale subtrees too.)
  var since = 0;
  function walk(f) {
    while (f) {
      // A bailout on the way to an update deeper down also gets a fresh
      // stamp, but keeps the very same props and state objects: not a render
      // (its children are still walked).
      var bailed = f.alternate && f.memoizedProps === f.alternate.memoizedProps &&
        f.memoizedState === f.alternate.memoizedState;
      if (f.actualStartTime >= since) {
        var name = !bailed && nameOf(f);
        if (name) {
          var s = stats[name] || (stats[name] = {renders: 0, ms: 0});
          s.renders++;
          s.ms += f.selfBaseDuration || 0;
          if (window.__why === name && f.alternate) {
            var a = f.alternate, why = [];
            if (a.memoizedState !== f.memoizedState) why.push('state');
            var pa = a.memoizedProps || {}, pb = f.memoizedProps || {};
            for (var k in pb) if (pa[k] !== pb[k]) why.push(k);
            var w = (window.__whyLog = window.__whyLog || {});
            var key = why.join(',') || 'parent';
            w[key] = (w[key] || 0) + 1;
          }
          if (BASIC.test(name)) {
            var o = ownerOf(f);
            var so = owners[o] || (owners[o] = {renders: 0, ms: 0});
            so.renders++;
            so.ms += f.selfBaseDuration || 0;
          }
        }
        if (f.child) walk(f.child);
      }
      f = f.sibling;
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: function () { return 1; },
    checkDCE: function () {},
    onScheduleFiberRoot: function () {},
    onCommitFiberUnmount: function (_id, f) {
      // Which app components React unmounts (window.__unmounts), to check a
      // subtree that stays on screen was really deleted.
      var n = nameOf(f);
      if (n && !BASIC.test(n)) {
        var u = (window.__unmounts = window.__unmounts || []);
        if (u.length < 400) u.push(n + (f.key ? '[' + f.key + ']' : ''));
      }
    },
    onPostCommitFiberRoot: function () {},
    onCommitFiberRoot: function (_id, root) { commits++; walk(root.current.child); since = performance.now(); },
  };
  window.__renderStats = function (reset) {
    var rows = Object.keys(stats).map(function (k) { return [k, stats[k]]; })
      .sort(function (a, b) { return b[1].ms - a[1].ms; }).slice(0, 40)
      .map(function (r) { return ('      ' + r[1].ms.toFixed(0)).slice(-6) + ' ms ' + ('      ' + r[1].renders).slice(-6) + 'x ' + r[0]; });
    var orows = Object.keys(owners).map(function (k) { return [k, owners[k]]; })
      .sort(function (a, b) { return b[1].ms - a[1].ms; }).slice(0, 20)
      .map(function (r) { return ('      ' + r[1].ms.toFixed(0)).slice(-6) + ' ms ' + ('      ' + r[1].renders).slice(-6) + 'x in ' + r[0]; });
    var out = 'commits ' + commits + '\n' + rows.join('\n') + '\n-- building blocks by owner --\n' + orows.join('\n');
    if (reset) { stats = {}; owners = {}; commits = 0; }
    return out;
  };
})();
