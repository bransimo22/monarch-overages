module.exports = { content: ['./docs/app.js'], theme: { extend: {
  colors: { bg: 'var(--bg)', panel: 'var(--panel)', line: 'var(--line)', ink: 'var(--ink)', mute: 'var(--mute)', head: 'var(--head)', accent: 'var(--accent)', accentbg: 'var(--accent-bg)', over: 'var(--over)', overbg: 'var(--over-bg)', under: 'var(--under)', underbg: 'var(--under-bg)', warn: 'var(--warn)', warnbg: 'var(--warn-bg)', side: 'var(--side)', sideink: 'var(--side-ink)' },
  fontFamily: { sans: ['"IBM Plex Sans"', 'system-ui', 'Segoe UI', 'sans-serif'], disp: ['"IBM Plex Sans Condensed"', '"IBM Plex Sans"', 'system-ui', 'sans-serif'] },
  fontSize: { xxs: ['10.5px', '14px'], xs: ['12px', '16px'], sm: ['13px', '18px'] } } }, corePlugins: { preflight: true } };
