// 在首屏渲染前应用主题与外观偏好，避免闪烁。
// 放在独立文件里而不是内联在 index.html：页面 CSP 的 script-src 不允许内联脚本。
(function () {
  try {
    var mode = localStorage.getItem('kmail_theme') || 'system';
    var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var isDark = mode === 'dark' || (mode === 'system' && sysDark);
    var root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    var raw = localStorage.getItem('kmail_ui_prefs_v1');
    if (raw) {
      var p = JSON.parse(raw);
      if (p.visualStyle) root.dataset.style = p.visualStyle;
      if (p.accentColor) root.dataset.accent = p.accentColor;
      if (p.glassIntensity) root.dataset.glassIntensity = p.glassIntensity;
      if (typeof p.ambientGlow === 'boolean') root.dataset.ambient = String(p.ambientGlow);
      if (p.uiDensity) root.dataset.density = p.uiDensity;
      if (p.fontScale) root.dataset.fontScale = p.fontScale;
      if (p.navLayout) root.dataset.navLayout = p.navLayout;
      var ct = isDark ? (p.darkColorTheme || 'midnight') : (p.lightColorTheme || 'raycastLight');
      root.dataset.colorTheme = ct;
    } else {
      root.dataset.style = 'liquidGlass';
      root.dataset.colorTheme = isDark ? 'midnight' : 'raycastLight';
      root.dataset.accent = 'indigo';
      root.dataset.glassIntensity = 'balanced';
      root.dataset.ambient = 'true';
      root.dataset.density = 'comfortable';
      root.dataset.fontScale = 'default';
      root.dataset.navLayout = 'topCapsules';
    }
  } catch (e) {}
})();
